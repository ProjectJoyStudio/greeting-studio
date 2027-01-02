import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { PHOTO_PRODUCTS } from './photo-scope';
// Create Card is the default, so its existing calls are unchanged; Live Cards names itself.
const product = z.enum(PHOTO_PRODUCTS).default('create_card');
const session = z.object({ sessionKey: z.string().min(1).max(64), product });
export const getCardPhotos = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(d => session.parse(d)).handler(async ({ data, context }) => {
  const { cardPhotoState } = await import('./photos.server');
  return cardPhotoState(context.userId, data.sessionKey, data.product);
});
export const reserveCardPhoto = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(d => session.extend({ id: z.string().uuid(), faces: z.number().int().min(1).max(50), detectionMethod: z.literal('browser_face_detector') }).parse(d)).handler(async ({ data, context }) => {
  const { cardPhotoPolicy, cardPhotoState, acceptsCardPhotos, PHOTO_SCOPE } = await import('./photos.server');
  const [models, state] = await Promise.all([cardPhotoPolicy(data.product), cardPhotoState(context.userId, data.sessionKey, data.product)]);
  if (state.closed) throw new Error('order_not_open');
  const model = models.find(m => acceptsCardPhotos({...m,minPhotos:1}, state.photos.length + 1, state.photos.reduce((n,p) => n+p.faces,0)+data.faces));
  if (!model || !model.references) throw new Error('photo_limits');
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const { data: key, error } = await supabaseAdmin.rpc(PHOTO_SCOPE[data.product].reserve, { _user: context.userId, _session: data.sessionKey, _id: data.id, _faces: data.faces, _max_photos: model.maxPhotos, _max_faces: model.maxFaces });
  if (error || !key) throw new Error(error?.message ?? 'photo_reservation_failed');
  const { signedCustomerUpload } = await import('@/lib/storage/customer-files.server');
  return { url: await signedCustomerUpload(key, 'image/jpeg', 120) };
});
export const finishCardPhoto = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(d => z.object({ id: z.string().uuid(), ready: z.boolean(), product }).parse(d)).handler(async ({ data, context }) => {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const { PHOTO_SCOPE, photoOrderById } = await import('./photos.server');
  const scope = PHOTO_SCOPE[data.product];
  const { data: row, error } = await supabaseAdmin.from(scope.table).select('storage_path,order_id,active').eq('id', data.id).eq('user_id', context.userId).is('files_deleted_at',null).maybeSingle();
  if (error || !row) throw new Error('photo_not_found');
  if (!(await photoOrderById(context.userId, row.order_id, data.product)).open) throw new Error('order_not_open');
  if (data.ready) {
    if (!row.active) throw new Error('photo_not_active');
    const { storageFor } = await import('@/lib/storage/registry.server');
    const storage = storageFor('primary');
    if (!storage) throw new Error('r2_unavailable');
    const info = await storage.head(row.storage_path);
    if (!info || info.sizeBytes > 4*1024*1024 || info.sizeBytes < 3) throw new Error('photo_resources');
    const signature = await storage.readRange(row.storage_path,0,2);
    if (signature[0] !== 255 || signature[1] !== 216 || signature[2] !== 255) throw new Error('photo_format');
    const { verifyCardPhoto } = await import('./photo-verification.server');
    await verifyCardPhoto(context.userId,data.id,data.product);
    const { adoptUploadedCustomerFile } = await import('@/lib/storage/customer-files.server');
    await adoptUploadedCustomerFile(row.storage_path);
  }
  const finish = await supabaseAdmin.rpc(scope.finish, { _user: context.userId, _id: data.id, _ready: data.ready });
  if (finish.error) throw new Error(finish.error.message);
  return { ok: true };
});
