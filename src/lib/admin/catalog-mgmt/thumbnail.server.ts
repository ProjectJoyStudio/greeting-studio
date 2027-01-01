import { genuineThumbnail } from './thumbnail-rules';
type Context = { userId: string; supabase: unknown };
export async function requireThumbnailStaff(context: Context, superOnly = false) {
 const db = context.supabase as any;
 const { data, error } = await db.rpc(superOnly ? 'is_super_admin' : 'staff_section', superOnly ? { _user_id: context.userId } : { _user_id: context.userId, _section: 'catalog' });
 if (error || data !== true) throw new Error('forbidden');
}
export async function thumbnailDb() { const { supabaseAdmin } = await import('@/integrations/supabase/client.server'); return supabaseAdmin; }
export async function claimThumbnail(context: Context, sourceId: string): Promise<{ thumbnailId?: string; assetId?: string; token?: string; key?: string; uploadUrl?: string; sourceUrl?: string; uploadedSize?: number }> {
 await requireThumbnailStaff(context);
 const db = await thumbnailDb();
 const { data: source, error } = await db.from('media_assets').select('*').eq('id', sourceId).is('deleted_at', null).single();
 if (error || !source || source.asset_type !== 'image' || !source.file_size || source.file_size > 10 * 1024 * 1024) throw new Error('thumbnail_source_invalid');
 if (source.purpose !== 'catalog_background') {
   const reference = await db.from('catalog_backgrounds').select('id').eq('primary_media_asset_id', sourceId).is('deleted_at',null).limit(1).maybeSingle();
   if (reference.error || !reference.data) throw new Error('thumbnail_source_invalid');
 }
 // Filter all references in the database before taking one; do not miss a valid
 // shared thumbnail just because the first background has an invalid alias.
 const { data: background, error: bgError } = await db.from('catalog_backgrounds')
   .select('thumbnail:media_assets!catalog_backgrounds_thumbnail_media_asset_id_fkey!inner(*)')
   .eq('primary_media_asset_id', sourceId).is('deleted_at', null)
   .neq('thumbnail.id', sourceId).is('thumbnail.deleted_at', null)
   .gt('thumbnail.width', 0).lte('thumbnail.width', 400)
   .gt('thumbnail.height', 0).lte('thumbnail.height', 400)
   .gt('thumbnail.file_size', 0).lte('thumbnail.file_size', 204800)
   .or(`storage_bucket.neq.${JSON.stringify(source.storage_bucket)},storage_path.neq.${JSON.stringify(source.storage_path)}`, { referencedTable: 'thumbnail' })
   .order('id').limit(1).maybeSingle();
 if (bgError) throw bgError;
 const thumb = background?.thumbnail;
 if (genuineThumbnail(source, thumb ?? undefined) && thumb) {
   const { error: reuseError } = await db.rpc('catalog_reuse_thumbnail', { _source: sourceId, _asset: thumb.id });
   if (reuseError) throw reuseError;
   return { thumbnailId: thumb.id };
 }
 const token = crypto.randomUUID(); const proposedKey = `system/catalog/backgrounds/${token}.webp`;
 const { data: job, error: claimError } = await db.rpc('catalog_claim_thumbnail', { _source: sourceId, _token: token, _key: proposedKey });
 if (claimError || !job) throw claimError ?? new Error('thumbnail_claim_failed');
 if (job.completed_at && job.thumbnail_asset_id) {
   const { error: attachError } = await db.rpc("catalog_finish_thumbnail", { _source: sourceId, _token: job.token, _asset: job.thumbnail_asset_id });
   if (attachError) throw attachError;
   return { thumbnailId: job.thumbnail_asset_id };
 }
 if (job.token !== token) throw new Error('thumbnail_busy');
 const { data: existing, error: existingError } = await db.from('media_assets').select('id').eq('storage_bucket','r2').eq('storage_path',job.object_key).is('deleted_at',null).limit(1).maybeSingle();
 if (existingError) throw existingError;
 const { storageFor } = await import('@/lib/storage/registry.server');
 const primary = storageFor('primary'); if (!primary) throw new Error('r2_not_configured');
 const uploaded = await primary.head(job.object_key);
 const uploadUrl = await primary.signedWriteUrl(job.object_key, 600, 'image/webp');
 if (!uploadUrl) throw new Error('thumbnail_upload_unavailable');
 let sourceUrl: string | null = null;
 if (source.storage_bucket === 'r2') {
   const { signSiteMedia } = await import('@/lib/site-media/site-media.server');
   if (!source.storage_path.startsWith('system/catalog/')) throw new Error('thumbnail_source_invalid');
   sourceUrl = await signSiteMedia(source.storage_path);
 } else {
   const result = await db.storage.from(source.storage_bucket).createSignedUrl(source.storage_path,600);
   sourceUrl = result.data?.signedUrl ?? null;
 }
 return { token, key: job.object_key, uploadUrl, ...(uploaded ? { uploadedSize: uploaded.sizeBytes } : {}), ...(sourceUrl ? { sourceUrl } : {}), ...(existing ? { assetId: existing.id } : {}) };
}
export async function finishThumbnail(context: Context, data: { sourceId: string; token: string; assetId: string }) {
 await requireThumbnailStaff(context);
 const db = await thumbnailDb();
 const { error } = await db.rpc('catalog_finish_thumbnail', { _source: data.sourceId, _token: data.token, _asset: data.assetId });
 if (error) throw error;
}
