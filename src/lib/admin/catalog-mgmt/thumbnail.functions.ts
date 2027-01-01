import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
export const claimCatalogThumbnail = createServerFn({ method: 'POST' })
 .middleware([requireSupabaseAuth]).inputValidator(z.object({ sourceId: z.string().uuid() }))
 .handler(async ({ context, data }) => {
   const { claimThumbnail } = await import('./thumbnail.server');
   return claimThumbnail(context, data.sourceId);
 });
export const finishCatalogThumbnail = createServerFn({ method: 'POST' })
 .middleware([requireSupabaseAuth]).inputValidator(z.object({ sourceId: z.string().uuid(), token: z.string().uuid(), assetId: z.string().uuid() }))
 .handler(async ({ context, data }) => {
   const { finishThumbnail } = await import('./thumbnail.server');
   await finishThumbnail(context, data);
   return { ok: true };
 });
export const missingCatalogThumbnails = createServerFn({ method: 'GET' })
 .middleware([requireSupabaseAuth]).handler(async ({ context }): Promise<string[]> => {
   const { requireThumbnailStaff, thumbnailDb } = await import('./thumbnail.server');
   await requireThumbnailStaff(context, true);
   const db = await thumbnailDb();
   const { data, error } = await db.rpc('catalog_missing_thumbnails');
   if (error) throw error;
   return data ?? [];
 });

export const releaseCatalogThumbnail = createServerFn({ method: 'POST' })
 .middleware([requireSupabaseAuth]).inputValidator(z.object({ sourceId: z.string().uuid(), token: z.string().uuid() }))
 .handler(async ({ context, data }) => {
   const { requireThumbnailStaff, thumbnailDb } = await import('./thumbnail.server');
   await requireThumbnailStaff(context);
   const db = await thumbnailDb();
   const { error } = await db.from('catalog_thumbnail_jobs').update({ locked_until: new Date().toISOString() }).eq('source_asset_id', data.sourceId).eq('token', data.token).is('completed_at',null);
   if (error) throw error;
   return { ok: true };
 });
