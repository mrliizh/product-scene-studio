import { MAX_IMAGE_BYTES } from './studio';
async function decode(blob: Blob): Promise<ImageBitmap | HTMLImageElement> {
  try { return await createImageBitmap(blob, { imageOrientation: 'from-image' }); }
  catch {
    const url = URL.createObjectURL(blob);
    try { const img = new Image(); img.src = url; await img.decode(); return img; }
    finally { URL.revokeObjectURL(url); }
  }
}
const toBlob = (canvas: HTMLCanvasElement, quality: number) => new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('图片压缩失败，请重新选择。')), 'image/jpeg', quality));
export async function compressImage(original: File) {
  if (original.size > 60_000_000) throw new Error('照片超过 60 MB，请选择较小的原图。');
  if (!original.type.startsWith('image/') && !/\.(heic|heif)$/i.test(original.name)) throw new Error('请选择一张商品照片。');
  let decoded: ImageBitmap | HTMLImageElement;
  try { decoded = await decode(original); }
  catch {
    if (/hei[cf]/i.test(original.type + original.name)) {
      const { default: heic2any } = await import('heic2any');
      const converted = await heic2any({ blob: original, toType: 'image/jpeg', quality: 0.92 });
      decoded = await decode(Array.isArray(converted) ? converted[0] : converted);
    } else throw new Error('无法读取图片，请选择 JPG、PNG、WebP 或 HEIC 照片。');
  }
  try {
    const width = decoded instanceof HTMLImageElement ? decoded.naturalWidth : decoded.width;
    const height = decoded instanceof HTMLImageElement ? decoded.naturalHeight : decoded.height;
    if (!width || !height) throw new Error('图片尺寸无效。');
    const canvas = document.createElement('canvas');
    let scale = Math.min(1, 2560 / Math.max(width, height));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('当前浏览器不支持图片处理，请换用新版浏览器。');
    let result: Blob | undefined;
    for (let resize = 0; resize < 7; resize++) {
      canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
      context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(decoded, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.92, 0.85, 0.76, 0.65]) { result = await toBlob(canvas, quality); if (result.size <= MAX_IMAGE_BYTES) break; }
      if (result && result.size <= MAX_IMAGE_BYTES) break;
      scale *= 0.75;
    }
    if (!result || result.size > MAX_IMAGE_BYTES) throw new Error('无法压缩到 3 MB，请换一张照片。');
    const thumb = document.createElement('canvas');
    const thumbnailScale = Math.min(1, 320 / Math.max(width, height));
    thumb.width = Math.round(width * thumbnailScale); thumb.height = Math.round(height * thumbnailScale);
    const tc = thumb.getContext('2d')!;
    tc.fillStyle = '#fff'; tc.fillRect(0, 0, thumb.width, thumb.height); tc.drawImage(decoded, 0, 0, thumb.width, thumb.height);
    return { file: new File([result], original.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' }), preview: thumb.toDataURL('image/jpeg', 0.82), originalSize: original.size, width: canvas.width, height: canvas.height };
  } finally { if ('close' in decoded) decoded.close(); }
}
