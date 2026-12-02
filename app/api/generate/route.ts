import { dify, getUser, guardOrigin, imageUrls, safeError, seal, stopTask } from '@/lib/dify-server';
import { MAX_IMAGE_BYTES, RATIOS, SCENES, readSSE, type StudioEvent } from '@/lib/studio';

const active = new Set<string>();
export const dynamic = 'force-dynamic';
export async function POST(request: Request) {
  let user = '';
  try {
    guardOrigin(request);
    if (Number(request.headers.get('content-length')) > MAX_IMAGE_BYTES + 100_000) return Response.json({ error: '图片必须压缩到 3 MB 以内。' }, { status: 413 });
    const form = await request.formData();
    const file = form.get('file');
    const ratio = String(form.get('ratio') || '1:1');
    const scene = String(form.get('scene') || SCENES[0]);
    const count = Number(form.get('count') || 2);
    const prompt = String(form.get('prompt') || '').trim();
    const conversationId = String(form.get('conversationId') || '');
    if (!(file instanceof File) || !file.size) throw new Error('请先上传一张商品照片。');
    if (file.size > MAX_IMAGE_BYTES) throw new Error('图片必须压缩到 3 MB 以内。');
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('请上传 JPG、PNG、WebP，或让浏览器先转换手机照片。');
    const signature = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const validImage = (signature[0] === 255 && signature[1] === 216) || (signature[0] === 137 && signature[1] === 80 && signature[2] === 78 && signature[3] === 71) || (String.fromCharCode(...signature.slice(0, 4)) === 'RIFF' && String.fromCharCode(...signature.slice(8)) === 'WEBP');
    if (!validImage) throw new Error('文件不是有效的商品图片，请重新选择。');
    if (!RATIOS.includes(ratio as typeof RATIOS[number]) || !SCENES.includes(scene as typeof SCENES[number]) || !Number.isInteger(count) || count < 1 || count > 4) throw new Error('请选择有效的尺寸、场景和 1–4 张数量。');
    if (prompt.length > 2000) throw new Error('描述请控制在 2000 字以内。');
    if (conversationId && !/^[\da-f-]{36}$/i.test(conversationId)) throw new Error('对话标识无效，请新建对话。');
    const session = await getUser(request); user = session.user;
    if (active.has(user)) return Response.json({ error: '上一组图片仍在生成中，请稍候。' }, { status: 409 });
    active.add(user);
    const upstream = new AbortController();
    const timeout = setTimeout(() => upstream.abort(), 6 * 60_000);
    let taskId = '', closed = false, completed = false;
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        // Don't return the generation promise from start: consumers must be
        // able to pull queued status frames while Dify is still working.
        void (async () => {
        const send = (event: StudioEvent) => { if (!closed) controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`)); };
        const heartbeat = setInterval(() => { if (!closed) controller.enqueue(encoder.encode(': heartbeat\n\n')); }, 15000);
        try {
          send({ type: 'stage', stage: 'upload', title: '正在上传商品照片', detail: '照片已在浏览器中处理，正在安全传送。' });
          const upload = new FormData(); upload.append('file', file); upload.append('user', user);
          const uploaded = await (await dify('/files/upload', { method: 'POST', body: upload, signal: upstream.signal })).json() as { id: string };
          if (!uploaded.id) throw new Error('照片上传未返回文件 ID，请重试。');
          const ref = { type: 'image', transfer_method: 'local_file', upload_file_id: uploaded.id };
          const query = `请根据商品照片生成 ${count} 张商品场景图。画面比例：${ratio}；场景类型：${scene}。保留商品的外形、颜色、品牌标识和关键细节。${prompt ? `补充要求：${prompt}` : ''}`;
          send({ type: 'stage', stage: 'create', title: '正在启动创作', detail: '通常需要 1–2 分钟，下面会同步实际执行步骤。' });
          const response = await dify('/chat-messages', { method: 'POST', signal: upstream.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ inputs: { product_image: ref, ratio, scene, count }, query, response_mode: 'streaming', conversation_id: conversationId || undefined, user, auto_generate_name: false }) });
          if (!response.body) throw new Error('生成服务没有返回数据，请重试。');
          let answer = '', workflowEnded = false, images = 0, partialWarning = '';
          const seen = new Set<string>();
          const addImages = async (value: unknown) => {
            for (const url of imageUrls(value)) {
              // Dify re-signs the same tool file in each event. Its UUID path is
              // stable even though timestamp/nonce/sign query values change.
              const parsed = new URL(url);
              const identity = /\/files\/(?:tools\/)?[\da-f-]{36}/i.test(parsed.pathname) ? `${parsed.origin}${parsed.pathname}` : url;
              if (seen.has(identity) || url.includes(uploaded.id)) continue;
              seen.add(identity);
              const id = crypto.randomUUID();
              const token = await seal({ url, user, expires: Date.now() + 86400_000, name: `product-${++images}` }, 'media');
              send({ type: 'image', image: { id, url: `/api/media?token=${encodeURIComponent(token)}`, name: `商品场景 ${images}` } });
            }
          };
          await readSSE(response.body, async event => {
            const data = (event.data || {}) as Record<string, unknown>;
            if (event.task_id && !taskId) {
              taskId = String(event.task_id);
              const stopToken = await seal({ taskId, user, expires: Date.now() + 600_000 }, 'stop');
              send({ type: 'session', stopToken, conversationId: typeof event.conversation_id === 'string' ? event.conversation_id : undefined });
            } else if (typeof event.conversation_id === 'string') send({ type: 'session', conversationId: event.conversation_id });
            if (event.event === 'workflow_started') send({ type: 'stage', stage: 'create', title: '创作已开始', detail: '正在根据商品特征构思场景。' });
            if (event.event === 'node_started' || event.event === 'node_finished') {
              const status = event.event === 'node_started' ? 'running' : data.status === 'failed' ? 'failed' : 'succeeded';
              send({ type: 'node', id: String(data.id || data.node_id || data.title), title: String(data.title || '图像处理'), status });
              if (status === 'failed') console.info('[Dify node]', JSON.stringify({ title: data.title, status: data.status, error: safeError(new Error(String(data.error || '节点失败'))) }));
              // Start inputs may echo the original photo. Only inspect downstream outputs.
              if (event.event === 'node_finished' && !['start', 'parameter-extractor'].includes(String(data.node_type))) await addImages(data.outputs);
            }
            if (['message', 'agent_message', 'message_replace'].includes(String(event.event))) {
              const chunk = String(event.answer || '');
              const replace = event.event === 'message_replace';
              answer = replace ? chunk : answer + chunk;
              send({ type: 'text', text: chunk, replace });
            }
            if (event.event === 'message_file' && event.type === 'image') await addImages(event);
            if (event.event === 'message_end') await addImages(answer);
            if (event.event === 'workflow_finished') {
              console.info('[Dify workflow]', JSON.stringify({ status: data.status, elapsed: data.elapsed_time, exceptions: data.exceptions_count }));
              if (!['succeeded', 'partial-succeeded'].includes(String(data.status))) throw new Error(String(data.error || '生成流程未能完成，请重试。'));
              if (data.status === 'partial-succeeded') partialWarning = 'Dify 有部分节点未完成，以下保留已成功生成的图片。';
              workflowEnded = true;
              await addImages(data.outputs);
            }
            if (event.event === 'error') throw new Error(String(event.message || '图像生成失败，请重试。'));
            if (event.event === 'workflow_paused' || event.event === 'human_input_required') throw new Error('此流程需要人工输入，请在 Dify 中完成确认后再生成。');
          });
          await addImages(answer);
          if (!workflowEnded) throw new Error('连接提前结束，尚未收到生成完成确认。请检查 Dify 运行记录后重试。');
          if (!images) throw new Error('流程已结束，但没有返回可用图片。请查看下方回复，并检查 Dify 图像节点的输出。');
          completed = true;
          send({ type: 'stage', stage: 'finish', title: '图片生成完成' });
          send({ type: 'done', count: images, warning: [partialWarning, images !== count ? `本次申请 ${count} 张，Dify 实际返回 ${images} 张，已全部展示。` : ''].filter(Boolean).join(' ') || undefined });
        } catch (error) {
          send({ type: 'error', message: safeError(error) });
          if (taskId && !completed) await stopTask(taskId, user).catch(() => {});
        } finally {
          clearInterval(heartbeat); clearTimeout(timeout); active.delete(user);
          if (!closed) { closed = true; controller.close(); }
        }
        })();
      },
      cancel() { closed = true; upstream.abort(); clearTimeout(timeout); active.delete(user); if (taskId && !completed) void stopTask(taskId, user).catch(() => {}); },
    });
    const headers = new Headers({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-store, no-transform', 'X-Accel-Buffering': 'no', 'X-Content-Type-Options': 'nosniff' });
    if (session.cookie) headers.set('Set-Cookie', session.cookie);
    return new Response(body, { headers });
  } catch (error) { if (user) active.delete(user); return Response.json({ error: safeError(error) }, { status: 400 }); }
}
