import { getUser, publicImageUrl, unseal } from '@/lib/dify-server';
export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const media = await unseal<{ url: string; user: string; expires: number; name: string }>(params.get('token') || '', 'media');
    const { user } = await getUser(request);
    if (user !== media.user || media.expires < Date.now()) return new Response('图片链接已过期，请重新生成。', { status: 403 });
    let url = publicImageUrl(media.url);
    if (!url) return new Response('无效图片地址', { status: 400 });
    let response: Response | undefined;
    for (let attempt = 0; attempt < 4; attempt++) {
      response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(45000), headers: { Accept: 'image/*' } });
      if (response.status >= 300 && response.status < 400) {
        const next = publicImageUrl(new URL(response.headers.get('location') || '', url).href);
        await response.body?.cancel();
        if (!next) throw new Error('无效重定向');
        url = next; continue;
      }
      break;
    }
    if (!response?.ok || !response.body) return new Response('原图暂时无法获取，请稍后重试。', { status: 502 });
    const type = response.headers.get('content-type')?.split(';')[0] || '';
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'].includes(type)) return new Response('返回的文件不是图片。', { status: 502 });
    const maxBytes = 25_000_000;
    if (Number(response.headers.get('content-length')) > maxBytes) { await response.body.cancel(); return new Response('图片过大。', { status: 413 }); }
    let received = 0;
    const limited = response.body.pipeThrough(new TransformStream({ transform(chunk, controller) { received += chunk.byteLength; if (received > maxBytes) controller.error(new Error('图片过大')); else controller.enqueue(chunk); } }));
    const extension = type.split('/')[1].replace('jpeg', 'jpg');
    return new Response(limited, { headers: { 'Content-Type': type, 'Content-Disposition': `${params.has('download') ? 'attachment' : 'inline'}; filename="${media.name}.${extension}"`, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' } });
  } catch { return new Response('图片暂时无法获取，链接可能已过期。', { status: 502 }); }
}
