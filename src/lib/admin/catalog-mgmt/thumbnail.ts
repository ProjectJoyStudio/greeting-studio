import { thumbnailDimensions } from './thumbnail-rules';
import { claimCatalogThumbnail, finishCatalogThumbnail, missingCatalogThumbnails, releaseCatalogThumbnail } from './thumbnail.functions';
import { finalizeSiteMediaUpload, uploadSmallSiteMedia } from '@/lib/site-media/site-media.functions';

export { genuineThumbnail } from './thumbnail-rules';
/** Browser-only ordinary resizing, called only by an explicit upload/batch action. */
export async function resizeCatalogThumbnail(file: Blob): Promise<{ file: File; width: number; height: number }> {
  if (file.size > 10 * 1024 * 1024) throw new Error('thumbnail_source_too_large');
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width * bitmap.height > 40_000_000) throw new Error('thumbnail_dimensions_too_large');
    const { width, height } = thumbnailDimensions(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('thumbnail_canvas_unavailable');
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => b ? resolve(b) : reject(new Error('thumbnail_resize_failed')), 'image/webp', 0.82));
    canvas.width = 0; canvas.height = 0;
    if (blob.type !== 'image/webp' || blob.size > 200 * 1024) throw new Error('thumbnail_format_unavailable');
    return { file: new File([blob], 'thumbnail.webp', { type: 'image/webp' }), width, height };
  } finally { bitmap.close(); }
}
export async function prepareCatalogThumbnail(sourceId: string, file?: Blob) {
  const ticket = await claimCatalogThumbnail({ data: { sourceId } });
  if (ticket.thumbnailId) return ticket.thumbnailId;
  if (!ticket.token || !ticket.key || !ticket.uploadUrl) throw new Error('thumbnail_busy');
  try {
  let assetId = ticket.assetId;
  if (!assetId) {
    let source = file;
    if (!source) {
      if (!ticket.sourceUrl) throw new Error('thumbnail_source_unavailable');
      const response = await fetch(ticket.sourceUrl);
      if (!response.ok) throw new Error('thumbnail_source_unavailable');
      const length = Number(response.headers.get('content-length'));
      if (length > 10 * 1024 * 1024) throw new Error('thumbnail_source_too_large');
      if (!response.body) throw new Error('thumbnail_source_unavailable');
      const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let total = 0;
      try {
        for (;;) {
          const part = await reader.read(); if (part.done) break;
          total += part.value.byteLength;
          if (total > 10 * 1024 * 1024) { await reader.cancel(); throw new Error('thumbnail_source_too_large'); }
          chunks.push(part.value);
        }
      } finally { reader.releaseLock(); }
      source = new Blob(chunks as BlobPart[], { type: response.headers.get('content-type') ?? 'image/jpeg' });
    }
    const resized = await resizeCatalogThumbnail(source);
    if (ticket.uploadedSize === undefined) {
    try {
      const put = await fetch(ticket.uploadUrl, { method: 'PUT', headers: { 'content-type': 'image/webp' }, body: resized.file });
      if (!put.ok) throw new Error('thumbnail_upload_failed');
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      const bytes = new Uint8Array(await resized.file.arrayBuffer()); let binary = '';
      for (let offset = 0; offset < bytes.length; offset += 32768) binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
      const result = await uploadSmallSiteMedia({ data: { category: 'catalog', targetId: '', key: ticket.key, contentType: 'image/webp', fileSize: resized.file.size, dataBase64: btoa(binary) } });
      if (!result.ok) throw new Error(result.error ?? 'thumbnail_upload_failed');
    }
    }
    const result = await finalizeSiteMediaUpload({ data: { category: 'catalog', targetId: '', key: ticket.key, fileName: 'thumbnail.webp', contentType: 'image/webp', fileSize: ticket.uploadedSize ?? resized.file.size, width: resized.width, height: resized.height } });
    if (!result.ok || !result.mediaAssetId) throw new Error('thumbnail_registration_failed');
    assetId = result.mediaAssetId;
  }
  await finishCatalogThumbnail({ data: { sourceId, token: ticket.token, assetId } });
  return assetId;
  } catch (error) {
    try { await releaseCatalogThumbnail({ data: { sourceId, token: ticket.token } }); } catch { /* The lease expires if the request cannot be delivered. */ }
    throw error;
  }
}
export async function prepareMissingCatalogThumbnails(onProgress: (n: number) => void) {
  const ids = await missingCatalogThumbnails();
  let completed = 0;
  for (const id of ids) { await prepareCatalogThumbnail(id); onProgress(++completed); }
  return completed;
}
