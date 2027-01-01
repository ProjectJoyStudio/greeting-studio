export function genuineThumbnail(original: { id: string; storage_bucket: string; storage_path: string } | null, thumbnail: { id: string; storage_bucket: string; storage_path: string; width: number | null; height: number | null; file_size: number | null } | undefined) {
  return !!original && !!thumbnail && thumbnail.id !== original.id
    && (thumbnail.storage_bucket !== original.storage_bucket || thumbnail.storage_path !== original.storage_path)
    && thumbnail.width !== null && thumbnail.width > 0 && thumbnail.height !== null && thumbnail.height > 0 && Math.max(thumbnail.width, thumbnail.height) <= 400
    && thumbnail.file_size !== null && thumbnail.file_size > 0 && thumbnail.file_size <= 200 * 1024;
}

export function thumbnailDimensions(width: number, height: number) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) throw new Error('thumbnail_dimensions_invalid');
  const scale = Math.min(1,400 / Math.max(width,height));
  return { width: Math.max(1,Math.round(width*scale)), height: Math.max(1,Math.round(height*scale)) };
}
