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
  const { cardPhotoPolicy, cardPhotoState, acceptsCardPhotos, PHOTO_SCOPE, photoFailure } = await import('./photos.server');
  const [models, state] = await Promise.all([cardPhotoPolicy(data.product), cardPhotoState(context.userId, data.sessionKey, data.product)]);
  if (state.closed) throw new Error('order_not_open');
  // Create Card reservations provision one minimum face, not a trusted browser count.
  // Actual combined counts are enforced atomically after decoding the private upload.
  const provisionalFaces = data.product==='create_card' ? 1 : data.faces;
  const model = models.find(m => acceptsCardPhotos({...m,minPhotos:1}, state.photos.length + 1, state.photos.reduce((n,p) => n+p.faces,0)+provisionalFaces));
  if (!model || !model.references) throw new Error('photo_limits');
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const { data: key, error } = await supabaseAdmin.rpc(PHOTO_SCOPE[data.product].reserve, { _user: context.userId, _session: data.sessionKey, _id: data.id, _faces: provisionalFaces, _max_photos: model.maxPhotos, _max_faces: model.maxFaces });
  if (error || !key) throw photoFailure('reserve', data.product, error ?? 'no_storage_key', 'photo_reservation_failed', data.id);
  try {
    const { signedCustomerUpload } = await import('@/lib/storage/customer-files.server');
    return { url: await signedCustomerUpload(key, 'image/jpeg', 120) };
  } catch (e) { throw photoFailure('ticket', data.product, e, 'photo_storage_failed', data.id); }
});
export const finishCardPhoto = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(d => z.object({ id: z.string().uuid(), ready: z.boolean(), product }).parse(d)).handler(async ({ data, context }) => {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const { PHOTO_SCOPE, photoOrderById, photoFailure } = await import('./photos.server');
  const scope = PHOTO_SCOPE[data.product];
  let verifiedFaces: number | null = null;
  const { data: row, error } = await supabaseAdmin.from(scope.table).select('storage_path,order_id,active').eq('id', data.id).eq('user_id', context.userId).is('files_deleted_at',null).maybeSingle();
  if (error || !row) throw new Error('photo_not_found');
  if (!(await photoOrderById(context.userId, row.order_id, data.product)).open) throw new Error('order_not_open');
  if (data.ready) {
    if (!row.active) throw new Error('photo_not_active');
    try {
      const { storageFor } = await import('@/lib/storage/registry.server');
      const storage = storageFor('primary');
      if (!storage) throw new Error('r2_unavailable');
      const info = await storage.head(row.storage_path);
      if (!info || info.sizeBytes > 4*1024*1024 || info.sizeBytes < 3) throw new Error('photo_resources');
      const signature = await storage.readRange(row.storage_path,0,2);
      if (signature[0] !== 255 || signature[1] !== 216 || signature[2] !== 255) throw new Error('photo_format');
    } catch (e) { throw photoFailure('storage', data.product, e, 'photo_storage_failed', data.id); }
    try {
      const { verifyCardPhoto } = await import('./photo-verification.server');
      verifiedFaces=(await verifyCardPhoto(context.userId,data.id,data.product)).faces;
    } catch (e) { throw photoFailure('verification', data.product, e, 'photo_verification_failed', data.id); }
    try {
      const { adoptUploadedCustomerFile } = await import('@/lib/storage/customer-files.server');
      await adoptUploadedCustomerFile(row.storage_path);
    } catch (e) { throw photoFailure('storage', data.product, e, 'photo_storage_failed', data.id); }
  }
  const finish = await supabaseAdmin.rpc(scope.finish, { _user: context.userId, _id: data.id, _ready: data.ready });
  if (finish.error) throw photoFailure('record', data.product, finish.error, 'photo_save_failed', data.id);
  return { ok: true, faces: verifiedFaces };
});

/** Immutable references used for this exact card; removing an editing photo never rewrites them. */
export const getCardReferencePhotos = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth])
  .inputValidator(d => z.object({ cardId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const card = await context.supabase.from('user_greeting_cards').select('reference_photo_ids,reference_session_key').eq('id',data.cardId).eq('user_id',context.userId).is('deleted_at',null).is('permanently_deleted_at',null).single();
    if (card.error) throw new Error('photo_records_unavailable');
    if (!card.data.reference_session_key || card.data.reference_photo_ids?.length === 0) return [];
    const order = await context.supabase.from('user_card_attempt_sessions').select('id').eq('user_id',context.userId).eq('session_key',card.data.reference_session_key).single();
    if (order.error) throw new Error('photo_records_unavailable');
    let query = context.supabase.from('create_card_photos').select('id,storage_bucket,storage_path,verified_face_count,face_count').eq('user_id',context.userId).eq('order_id',order.data.id).is('files_deleted_at',null);
    if (card.data.reference_photo_ids) query = query.in('id',card.data.reference_photo_ids);
    const photos = await query.order('created_at').limit(8);
    if (photos.error) throw new Error('photo_records_unavailable');
    const { signedCustomerUrl } = await import('@/lib/storage/customer-files.server');
    return Promise.all((photos.data ?? []).map(async p => ({ id:p.id,faces:p.verified_face_count ?? p.face_count,url:await signedCustomerUrl(p.storage_bucket,p.storage_path,900) })));
  });
