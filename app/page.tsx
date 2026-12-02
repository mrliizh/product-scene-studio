'use client';
import { useEffect, useRef, useState } from 'react';
import { Aperture, Sparkles, Plus, ImagePlus, X, Check, Download, Expand, LoaderCircle, Minus, ChevronDown, SlidersHorizontal, CircleHelp, RotateCcw, Square, Image as ImageIcon, CircleAlert, CheckCheck, Paperclip } from 'lucide-react';
import { compressImage } from '@/lib/compress-image';
import { RATIOS, SCENES, readSSE, type GeneratedImage, type StudioEvent } from '@/lib/studio';
type Photo = Awaited<ReturnType<typeof compressImage>>;
type Run = { id: string; prompt: string; preview: string; ratio: string; scene: string; count: number; started: number; finished?: number; status: 'running' | 'done' | 'error' | 'stopped'; title: string; stage: string; detail?: string; answer: string; images: GeneratedImage[]; nodes: { id: string; title: string; status: string }[]; error?: string; warning?: string };
const PRESETS = [
  { name: '自然光影', note: '清晨柔光 · 真实质感', style: 'natural', prompt: '清晨柔和的阳光，干净的浅色桌面，绿植投影，突出商品真实材质与精致细节。' },
  { name: '极简棚拍', note: '几何构图 · 聚焦商品', style: 'minimal', prompt: '高级极简棚拍，浅灰背景，几何展台，柔和阴影，聚焦商品外观与精致细节。' },
  { name: '生活片刻', note: '日常场景 · 自然交互', style: 'lifestyle', prompt: '生活方式摄影，人在日常场景中真实使用商品，画面松弛、明亮、有温度。' },
];
const sizeLabel = (n: number) => n >= 1_000_000 ? `${(n / 1_000_000).toFixed(2)} MB` : `${Math.ceil(n / 1000)} KB`;
const timeLabel = (ms: number) => `${Math.floor(Math.max(0, ms) / 60000)}:${String(Math.floor(Math.max(0, ms) / 1000) % 60).padStart(2, '0')}`;
const cleanAnswer = (s: string) => s.replace(/!\[[^\]]*\]\([^)]+\)/g, '').replace(/https?:\/\/[^\s<>]+/g, '').replace(/\n{3,}/g, '\n\n').trim();
export default function Studio() {
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [prompt, setPrompt] = useState('');
  const [ratio, setRatio] = useState<string>('1:1');
  const [scene, setScene] = useState<string>(SCENES[0]);
  const [count, setCount] = useState(2);
  const [runs, setRuns] = useState<Run[]>([]);
  const [conversationId, setConversationId] = useState('');
  const [loadingPhoto, setLoadingPhoto] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  const [help, setHelp] = useState(false);
  const [previewImage, setPreviewImage] = useState<GeneratedImage | null>(null);
  const [now, setNow] = useState(Date.now());
  const [restored, setRestored] = useState(false);
  const [toast, setToast] = useState('');
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const fileInput = useRef<HTMLInputElement>(null);
  const promptInput = useRef<HTMLTextAreaElement>(null);
  const liveRun = useRef<HTMLDivElement>(null);
  const controller = useRef<AbortController | null>(null);
  const stopToken = useRef(''); const locked = useRef(false);
  const helpDialog = useRef<HTMLDialogElement>(null); const imageDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { try { const data = JSON.parse(localStorage.getItem('frame-studio-v1') || 'null'); if (data?.runs) { setRuns(data.runs.map((r: Run) => r.status === 'running' ? { ...r, status: 'error', error: '页面在生成中关闭，结果尚未确认。请检查 Dify 记录后重试。' } : r)); setConversationId(data.conversationId || ''); } } catch {} setRestored(true); }, []);
  useEffect(() => { if (restored) { try { localStorage.setItem('frame-studio-v1', JSON.stringify({ runs: runs.slice(-12), conversationId })); } catch {} } }, [runs, conversationId, restored]);
  useEffect(() => { if (!busy) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [busy]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 4500); return () => clearTimeout(t); }, [toast]);
  useEffect(() => { if (help) helpDialog.current?.showModal(); else helpDialog.current?.close(); }, [help]);
  useEffect(() => { if (previewImage) imageDialog.current?.showModal(); else imageDialog.current?.close(); }, [previewImage]);
  async function choosePhoto(file?: File) {
    if (!file || locked.current || loadingPhoto) return;
    setError(''); setLoadingPhoto(true);
    try { setPhoto(await compressImage(file)); } catch (e) { setError(e instanceof Error ? e.message : '照片处理失败。'); }
    finally { setLoadingPhoto(false); if (fileInput.current) fileInput.current.value = ''; }
  }
  function updateRun(id: string, update: Partial<Run> | ((run: Run) => Partial<Run>)) { setRuns(previous => previous.map(run => run.id === id ? { ...run, ...(typeof update === 'function' ? update(run) : update) } : run)); }
  async function generate() {
    if (locked.current || loadingPhoto) return;
    if (!photo) { setError('先上传一张商品照片，就可以开始创作。'); fileInput.current?.click(); return; }
    locked.current = true; setBusy(true); setError(''); stopToken.current = '';
    const id = crypto.randomUUID();
    setRuns(previous => [...previous, { id, prompt: prompt.trim() || '为这件商品创作一组有质感的场景图。', preview: photo.preview, ratio, scene, count, started: Date.now(), status: 'running', title: '正在准备你的创作', stage: 'upload', answer: '', images: [], nodes: [] }]);
    setNow(Date.now()); setTimeout(() => liveRun.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
    const abort = new AbortController(); controller.current = abort;
    const form = new FormData();
    form.append('file', photo.file); form.append('prompt', prompt); form.append('ratio', ratio); form.append('scene', scene); form.append('count', String(count));
    if (conversationId) form.append('conversationId', conversationId);
    let ended = false;
    try {
      const response = await fetch('/api/generate', { method: 'POST', body: form, signal: abort.signal });
      if (!response.ok) { const data = await response.json() as { error?: string }; throw new Error(data.error || '暂时无法开始生成，请重试。'); }
      if (!response.body) throw new Error('没有收到生成响应，请重试。');
      await readSSE(response.body, raw => {
        const event = raw as unknown as StudioEvent;
        if (event.type === 'stage') updateRun(id, { title: event.title, stage: event.stage, detail: event.detail });
        if (event.type === 'node') updateRun(id, r => ({ nodes: [...r.nodes.filter(n => n.id !== event.id), { id: event.id, title: event.title, status: event.status }], ...(event.status === 'running' ? { title: event.title } : {}) }));
        if (event.type === 'text') updateRun(id, r => ({ answer: event.replace ? event.text : r.answer + event.text }));
        if (event.type === 'image') updateRun(id, r => ({ images: [...r.images, event.image] }));
        if (event.type === 'session') { if (event.conversationId) setConversationId(event.conversationId); if (event.stopToken) stopToken.current = event.stopToken; }
        if (event.type === 'done') { ended = true; updateRun(id, { status: 'done', title: '你的商品，有了新的打开方式。', finished: Date.now(), warning: event.warning }); }
        if (event.type === 'error') { ended = true; updateRun(id, { status: 'error', error: event.message, finished: Date.now() }); }
      });
      if (!ended) throw new Error('连接中断，尚未确认生成完成。请检查 Dify 记录后重试。');
    } catch (e) { updateRun(id, abort.signal.aborted ? { status: 'stopped', title: '已停止本次生成', finished: Date.now() } : { status: 'error', error: e instanceof Error ? e.message : '连接失败，请稍后重试。', finished: Date.now() }); }
    finally { locked.current = false; setBusy(false); setStopping(false); controller.current = null; }
  }
  async function stop() {
    if (stopping) return; setStopping(true);
    if (stopToken.current) { try { const r = await fetch('/api/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: stopToken.current }) }); if (!r.ok) throw new Error(); } catch { setToast('已断开本地连接；请在 Dify 运行记录中确认云端任务状态。'); } }
    controller.current?.abort();
  }
  async function download(img: GeneratedImage) {
    setToast('正在准备原图…');
    try { const r = await fetch(`${img.url}&download=1`); if (!r.ok) throw new Error(await r.text()); const blob = await r.blob(); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `${img.name}.${blob.type.split('/')[1]?.replace('jpeg', 'jpg') || 'png'}`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000); setToast('原图下载已开始'); }
    catch (e) { setToast(e instanceof Error ? e.message : '下载失败，请稍后重试。'); }
  }
  function newChat() { if (busy) return; setRuns([]); setConversationId(''); setPrompt(''); setPhoto(null); setError(''); window.scrollTo({ top: 0, behavior: 'smooth' }); }
  return <div className={`studio ${runs.length ? 'has-chat' : ''}`}>
    <header className="topbar"><a className="brand" href="/" aria-label="造物首页"><span className="brand-icon"><Aperture size={25} strokeWidth={1.7} /></span><span>造物<span className="brand-en">FRAME</span></span></a><span className="header-divider" /><span className="workspace-label">商品图工作台</span><div className="header-actions"><button className="help-button" onClick={() => setHelp(true)} aria-label="使用说明"><CircleHelp size={19} /></button><button className="new-chat" onClick={newChat} disabled={busy}><Plus size={17} />新建对话</button></div></header>
    <main>
      {!runs.length && <section className="welcome"><div className="eyebrow"><span>✳</span> YOUR PRODUCT. A NEW PERSPECTIVE.</div><h1>让商品，<span>成为主角。</span></h1><p className="intro">一张商品照，无限种好场景。<br className="mobile-break" />把创意交给造物，把好画面带走。</p><div className="visual-mark" aria-hidden="true">✳</div></section>}
      <div className="conversation" aria-label="创作对话">{runs.map((run, index) => <div className="turn" key={run.id} ref={index === runs.length - 1 ? liveRun : undefined}>
        <div className="user-message"><img src={run.preview} alt="本次上传的商品照片" /><div><p>{run.prompt}</p><div className="request-tags"><span>{run.ratio}</span><span>{run.scene}</span><span>{run.count} 张</span></div></div></div>
        <div className="assistant-message"><div className="agent-avatar"><Aperture size={21} /></div><div className="assistant-content"><div className="agent-name">造物<span>你的 AI 商品摄影师</span></div>
          <div className="response-title" aria-live="polite">{run.status === 'running' ? <><LoaderCircle size={19} className="spin" />{run.title}<span className="elapsed">{timeLabel(now - run.started)}</span></> : run.status === 'done' ? <><CheckCheck size={21} />{run.title}</> : run.status === 'stopped' ? '已停止本次生成' : <><CircleAlert size={20} />这次创作遇到了一点问题</>}</div>
          {run.status === 'running' && <div className="progress-card"><div className="progress-steps">{['上传商品', '创作场景', '交付图片'].map((label, i) => { const step = run.stage === 'upload' ? 0 : run.stage === 'create' ? 1 : 2; return <div key={label} className={i < step ? 'complete' : i === step ? 'current' : ''}><span>{i < step ? <Check size={13} /> : <span className="step-dot" />}</span>{label}</div>; })}</div><div className="progress-track"><span /></div><p>{now - run.started > 120000 ? '这一组需要多一点时间，生成仍在继续。请保持页面打开。' : run.detail || '通常需要 1–2 分钟，画面的细节值得一点等待。'}</p></div>}
          {run.nodes.length > 0 && <details className="node-details"><summary><SlidersHorizontal size={14} />{run.status === 'running' ? '查看实时步骤' : `查看创作过程 · ${run.nodes.length} 个步骤`}<ChevronDown size={14} /></summary><ol>{run.nodes.map(n => <li key={n.id}>{n.status === 'running' && run.status === 'running' ? <LoaderCircle size={13} className="spin" /> : n.status === 'failed' ? <CircleAlert size={13} /> : <Check size={13} />}<span>{n.title}</span><small>{n.status === 'running' ? run.status === 'running' ? '进行中' : '未确认' : n.status === 'failed' ? '失败' : '完成'}</small></li>)}</ol></details>}
          {run.error && <div className="error-box" role="alert">{run.error}</div>}{run.warning && <p className="result-note">{run.warning}</p>}
          {run.images.length > 0 && <div className="image-wall">{run.images.map((img, n) => <figure className="result-image" key={img.id}><button className="image-preview" style={{ aspectRatio: run.ratio.replace(':', '/') }} onClick={() => setPreviewImage(img)} aria-label={`放大查看${img.name}`}>{failedImages[img.id] ? <div className="image-fallback"><ImageIcon size={30} /><span>图片暂时无法加载</span><small>重新生成可获取新链接</small></div> : <img src={img.url} alt={`${run.scene} · 第 ${n + 1} 张生成结果`} onError={() => setFailedImages(p => ({ ...p, [img.id]: true }))} />}<span className="expand-icon"><Expand size={17} /></span></button><figcaption><div><span>{img.name}</span><small>{run.ratio} · AI 创作</small></div><button onClick={() => download(img)} className="download" aria-label={`下载${img.name}`}><Download size={17} /><span>下载原图</span></button></figcaption></figure>)}</div>}
          {run.answer && cleanAnswer(run.answer) && <details className="answer-details"><summary>查看创作说明<ChevronDown size={14} /></summary><div>{cleanAnswer(run.answer)}</div></details>}
          {run.status === 'done' && <div className="result-meta">已完成 {run.images.length} 张{run.finished ? ` · 用时 ${timeLabel(run.finished - run.started)}` : ''}<span>喜欢的画面，记得下载保存。</span></div>}
          {(run.status === 'error' || run.status === 'stopped') && !busy && <button className="retry" onClick={() => { setPrompt(run.prompt); setRatio(run.ratio); setScene(run.scene); setCount(run.count); setError(photo?.preview === run.preview ? '参数已恢复，点击生成可再次尝试。' : '参数已恢复，请重新上传这次使用的商品照片。'); promptInput.current?.focus(); }}><RotateCcw size={15} />恢复这次参数</button>}
        </div></div>
      </div>)}</div>
      <section className="composer-area" aria-label="商品图生成设置">
        {!runs.length && <div className="composer-heading"><span><Sparkles size={16} />从一张商品照开始</span><span>创意，由你定义</span></div>}
        <div className={`composer ${dragging ? 'dragging' : ''}`} onDragOver={e => { e.preventDefault(); setDragging(true); }} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }} onDrop={e => { e.preventDefault(); setDragging(false); void choosePhoto(e.dataTransfer.files[0]); }}>
          <input ref={fileInput} id="product-image" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif" className="visually-hidden" aria-label="上传商品照片" onChange={e => void choosePhoto(e.target.files?.[0])} disabled={busy || loadingPhoto} />
          <div className="input-row"><div className="upload-holder"><button className={`upload-photo ${photo ? 'has-photo' : ''}`} onClick={() => fileInput.current?.click()} disabled={busy || loadingPhoto} aria-label={photo ? '更换商品照片' : '上传商品照片'}>{loadingPhoto ? <><LoaderCircle size={24} className="spin" /><span>处理照片中</span></> : photo ? <img src={photo.preview} alt="已选商品照片" /> : <><ImagePlus size={27} strokeWidth={1.4} /><span>上传商品照</span></>}</button>{photo && !busy && <button className="remove-photo" aria-label="移除商品照片" onClick={() => setPhoto(null)}><X size={12} /></button>}</div>
          <div className="prompt-holder"><label htmlFor="creative-prompt" className="visually-hidden">画面描述</label><textarea ref={promptInput} id="creative-prompt" placeholder={runs.length ? '继续描述你的想法，比如：背景再简洁一些，换成暖色光…' : '想让商品出现在怎样的画面里？\n比如：午后阳光、极简展台，或一个真实的生活片刻…'} value={prompt} onChange={e => setPrompt(e.target.value)} maxLength={2000} disabled={busy} onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) { e.preventDefault(); void generate(); } }} /><div className="upload-note">{photo ? <><Check size={13} />{sizeLabel(photo.originalSize)}<span>→</span>{sizeLabel(photo.file.size)}<span>·</span>已优化，可生成</> : <><Paperclip size={13} />拖入或上传图片，手机照片自动压缩</>}<span className="optional-label">{prompt.length ? `${prompt.length}/2000` : '描述可选'}</span></div></div></div>
          <div className="composer-toolbar"><div className="settings"><label className="select-control ratio-control"><span className="ratio-symbol" style={{ aspectRatio: ratio.replace(':', '/') }} /><select aria-label="图片尺寸" value={ratio} onChange={e => setRatio(e.target.value)} disabled={busy}>{RATIOS.map(v => <option key={v}>{v}</option>)}</select><ChevronDown size={13} /></label><label className="select-control scene-control"><ImageIcon size={15} /><select aria-label="场景类型" value={scene} onChange={e => setScene(e.target.value)} disabled={busy}>{SCENES.map(v => <option key={v}>{v}</option>)}</select><ChevronDown size={13} /></label><div className="count-control" aria-label="生成数量"><button onClick={() => setCount(n => Math.max(1, n - 1))} disabled={busy || count <= 1} aria-label="减少生成数量"><Minus size={13} /></button><output aria-live="polite">{count}<span>张</span></output><button onClick={() => setCount(n => Math.min(4, n + 1))} disabled={busy || count >= 4} aria-label="增加生成数量"><Plus size={13} /></button></div></div>{busy ? <button className="generate stop" onClick={() => void stop()} disabled={stopping}><Square size={15} />{stopping ? '正在停止' : '停止生成'}</button> : <button className="generate" onClick={() => void generate()} disabled={loadingPhoto}><Sparkles size={17} />生成<span className="button-key">↵</span></button>}</div>
        </div>
        {error && <p className="composer-error" role="alert"><CircleAlert size={14} />{error}</p>}<div className="composer-footnote"><span>保留商品细节，让场景焕然一新</span><span>约 1–2 分钟 <span>·</span> ⌘ / Ctrl + Enter 生成</span></div>
      </section>
      {!runs.length && <section className="inspiration"><div className="section-label"><span>还没有灵感？从这里试试</span><span>选一个方向，开始创作</span></div><div className="preset-grid">{PRESETS.map((p, i) => <button className={`preset ${p.style}`} key={p.name} onClick={() => { setPrompt(p.prompt); promptInput.current?.focus(); }}><div className="preset-art" aria-hidden="true"><div className="art-light" /><div className="art-platform" /><div className="art-object"><div className="object-cap" /><div className="object-label"><span>FORM</span><span>everyday objects</span></div></div>{i === 0 && <div className="art-leaf" />}{i === 2 && <div className="art-fabric" />}<span className="preset-add"><Plus size={16} /></span></div><div className="preset-copy"><strong>{p.name}</strong><span>{p.note}</span></div></button>)}</div><p className="inspiration-caption">场景灵感示意 · 上传你的商品，创作专属画面</p></section>}
    </main>
    <footer className="page-footer"><span>FRAME STUDIO</span><span>让每一件好商品，被好好看见。</span><span>由 AI 创作，为灵感而生</span></footer>{toast && <div className="toast" role="status">{toast}</div>}
    <dialog ref={helpDialog} className="help-dialog" onCancel={() => setHelp(false)} onClick={e => { if (e.target === e.currentTarget) setHelp(false); }}><button className="dialog-close" aria-label="关闭使用说明" onClick={() => setHelp(false)}><X size={20} /></button><span className="dialog-eyebrow">A LITTLE GUIDE</span><h2>好画面，从一张照片开始。</h2><ol><li><strong>上传你的商品</strong><p>支持 JPG、PNG、WebP 和 HEIC。照片在浏览器中自动处理到 3 MB 以内。</p></li><li><strong>选择画面方向</strong><p>选择尺寸、场景和 1–4 张数量。也可以补充光线、背景、构图等想法。</p></li><li><strong>等待灵感成像</strong><p>通常需要 1–2 分钟。创作过程中可查看实时步骤，完成后点击图片放大或下载原图。</p></li></ol><p className="help-note">对话保存在当前浏览器。新建对话会清空本地记录。图片链接可能过期，请及时下载喜欢的结果。</p></dialog>
    <dialog ref={imageDialog} className="image-dialog" onCancel={() => setPreviewImage(null)} onClick={e => { if (e.target === e.currentTarget) setPreviewImage(null); }}><button className="dialog-close" aria-label="关闭图片预览" onClick={() => setPreviewImage(null)}><X size={21} /></button>{previewImage && <><img src={previewImage.url} alt={previewImage.name} /><div><span>{previewImage.name}</span><button className="download" onClick={() => download(previewImage)}><Download size={18} />下载原图</button></div></>}</dialog>
  </div>;
}
