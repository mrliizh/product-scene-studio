import { env } from 'cloudflare:workers';

type Secrets = { DIFY_API_BASE?: string; DIFY_ENCRYPTION_KEY?: string; DIFY_API_KEY_ENCRYPTED?: string };
const secrets = () => env as unknown as Secrets;
const encoder = new TextEncoder();
const bytes = (value: string) => Uint8Array.from(atob(value), c => c.charCodeAt(0));
const base64 = (value: Uint8Array) => btoa(String.fromCharCode(...value));
async function master() {
  const key = secrets().DIFY_ENCRYPTION_KEY;
  if (!key) throw new Error('服务端密钥尚未配置，请先运行 npm run setup:secret。');
  return crypto.subtle.importKey('raw', bytes(key), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export async function apiKey() {
  const value = secrets().DIFY_API_KEY_ENCRYPTED;
  if (!value) throw new Error('服务端密钥尚未配置，请先运行 npm run setup:secret。');
  const [iv, encrypted] = value.split('.');
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(iv) }, await master(), bytes(encrypted)));
}
export function apiBase() { return secrets().DIFY_API_BASE || 'https://api.dify.ai/v1'; }
export async function seal(value: object, purpose: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(purpose) }, await master(), encoder.encode(JSON.stringify(value)));
  return `${base64(iv)}.${base64(new Uint8Array(encrypted))}`;
}
export async function unseal<T>(token: string, purpose: string): Promise<T> {
  if (token.length > 20_000) throw new Error('无效凭证');
  const [iv, value] = token.split('.');
  const decoded = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(iv), additionalData: encoder.encode(purpose) }, await master(), bytes(value));
  return JSON.parse(new TextDecoder().decode(decoded));
}
export async function getUser(request: Request) {
  const cookie = request.headers.get('cookie')?.split(';').map(x => x.trim()).find(x => x.startsWith('studio_user='))?.slice(12);
  if (cookie) {
    try {
      const data = await unseal<{ user: string; expires: number }>(decodeURIComponent(cookie), 'session');
      if (data.expires > Date.now()) return { user: data.user, cookie: '' };
    } catch { /* Replace invalid/expired sessions. */ }
  }
  const user = `studio-${crypto.randomUUID()}`;
  const token = await seal({ user, expires: Date.now() + 30 * 86400_000 }, 'session');
  return { user, cookie: `studio_user=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000${new URL(request.url).protocol === 'https:' ? '; Secure' : ''}` };
}
export function guardOrigin(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin || origin !== new URL(request.url).origin) throw new Error('请求来源不匹配，请刷新当前页面后重试。');
}
export function safeError(error: unknown) {
  const message = error instanceof Error ? error.message : '生成服务暂时不可用，请稍后重试。';
  if (/abort|timeout/i.test(message)) return '本次请求已中断或超时，请稍后重新生成。';
  return message.replace(/app-[A-Za-z0-9_-]+/g, '[已隐藏]').slice(0, 450);
}
export async function dify(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${await apiKey()}`);
  const response = await fetch(`${apiBase()}${path}`, { ...init, headers, cache: 'no-store', redirect: 'manual' });
  if (response.status >= 300 && response.status < 400) { await response.body?.cancel(); throw new Error('Dify 接口发生了非预期重定向，请检查服务端地址。'); }
  if (!response.ok) {
    const data = await response.json().catch(() => ({})) as { message?: string; code?: string };
    if (response.status === 401) throw new Error('Dify 密钥无效或已过期，请更新服务端密钥。');
    if (response.status === 429) throw new Error('生成服务繁忙或额度已用完，请稍后重试并检查 Dify 额度。');
    throw new Error(`Dify 请求失败（${response.status}）：${data.message || data.code || '请检查应用配置'}`);
  }
  return response;
}
export async function stopTask(task: string, user: string) {
  const response = await dify(`/chat-messages/${encodeURIComponent(task)}/stop`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user }), signal: AbortSignal.timeout(15000) });
  await response.body?.cancel();
}

export function publicImageUrl(raw: string): string | null {
  try {
    const url = new URL(raw.replaceAll('&amp;', '&'), apiBase());
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return null;
    if (!host.includes('.') || /^[\d.]+$/.test(host) || host.includes(':') || /(^|\.)(localhost|local|internal|test|invalid)$/.test(host) || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return null;
    return url.href;
  } catch { return null; }
}

// Accept actual image outputs / markdown images, never arbitrary assistant links.
export function imageUrls(value: unknown, imageContext = false, depth = 0): string[] {
  if (depth > 12 || value == null) return [];
  if (typeof value === 'string') {
    const urls: string[] = [];
    for (const match of value.matchAll(/!\[[^\]]*\]\(\s*<?([^\s>)]+)>?(?:\s+["'][^"']*["'])?\s*\)/g)) urls.push(match[1]);
    for (const match of value.matchAll(/https?:\/\/[^\s<>"'\]\\]+/g)) {
      const candidate = match[0].replace(/[),.;]+$/, '');
      if (imageContext || /\.(?:png|jpe?g|webp|gif|avif)(?:[?#]|$)|\/files\/[^\s]+(?:image-preview|preview)/i.test(candidate)) urls.push(candidate);
    }
    if (imageContext && value.startsWith('/files/')) urls.push(value);
    if (/^\s*[\[{]/.test(value)) { try { urls.push(...imageUrls(JSON.parse(value), imageContext, depth + 1)); } catch {} }
    return urls.map(publicImageUrl).filter((x): x is string => !!x);
  }
  if (Array.isArray(value)) return value.flatMap(v => imageUrls(v, imageContext, depth + 1));
  if (typeof value === 'object') {
    const item = value as Record<string, unknown>;
    const isImage = item.type === 'image' || String(item.mime_type || '').startsWith('image/');
    return Object.entries(item).flatMap(([key, child]) => imageUrls(child, isImage || /^(?:images?|image_urls?|generated_images?|output_images?)$/.test(key), depth + 1));
  }
  return [];
}
