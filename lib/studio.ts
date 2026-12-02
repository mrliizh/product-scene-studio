export const RATIOS = ['1:1', '3:4', '4:3', '2:3', '3:2', '16:9', '9:16'] as const;
export const SCENES = ['两种都要', '纯商品展示场景', '人机交互场景'] as const;
export const MAX_IMAGE_BYTES = 3_000_000;
export type GeneratedImage = { id: string; url: string; name: string };
export type StudioEvent =
  | { type: 'stage'; title: string; stage: 'upload' | 'create' | 'finish'; detail?: string }
  | { type: 'node'; id: string; title: string; status: 'running' | 'succeeded' | 'failed' }
  | { type: 'text'; text: string; replace?: boolean }
  | { type: 'image'; image: GeneratedImage }
  | { type: 'session'; conversationId?: string; stopToken?: string }
  | { type: 'done'; count: number; warning?: string }
  | { type: 'error'; message: string };

// SSE frames can span arbitrary transport chunks; keep incomplete frames buffered.
export async function readSSE(body: ReadableStream<Uint8Array>, receive: (event: Record<string, unknown>) => void | Promise<void>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  async function dispatch(frame: string) {
    const data = frame.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
    if (!data || data === '[DONE]') return;
    let value: Record<string, unknown>;
    try { value = JSON.parse(data); } catch { return; }
    await receive(value);
  }
  try {
    while (true) {
      const { done, value } = await reader.read();
      pending += decoder.decode(value, { stream: !done }).replace(/\r\n/g, '\n');
      let boundary: number;
      while ((boundary = pending.indexOf('\n\n')) >= 0) {
        await dispatch(pending.slice(0, boundary));
        pending = pending.slice(boundary + 2);
      }
      if (pending.length > 4_000_000) throw new Error('生成服务返回的数据过大，请重试。');
      if (done) { if (pending.trim()) await dispatch(pending); break; }
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
