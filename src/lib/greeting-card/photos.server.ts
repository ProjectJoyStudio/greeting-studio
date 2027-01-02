import { supabaseAdmin as db } from '@/integrations/supabase/client.server';
import { acceptsCardPhotos, cardPhotoSettings } from './photo-settings';
import type { PhotoProduct } from './photo-scope';
import { photoErrorCode, photoErrorMessage, type PhotoErrorCode } from './photo-errors';
import { CARD_FACE_DETECTOR_VERSION } from './create-card-face-count';
/**
 * Logs where a photo upload stopped and returns an error carrying only a fixed code.
 * The detail is truncated and stripped of addresses; no account, path or file content is logged.
 */
export function photoFailure(stage: 'reserve' | 'ticket' | 'storage' | 'verification' | 'record', product: PhotoProduct, error: unknown, fallback: PhotoErrorCode, photoId: string): Error {
  const known = photoErrorCode(error), code = known ?? fallback;
  const entry = `[card-photo] ${JSON.stringify({ stage, product, code, photoId, detail: photoErrorMessage(error).replace(/https?:\/\/\S+/g, '[url]').replace(/users\/\S+/g, '[path]').slice(0, 300), timestamp: new Date().toISOString() })}`;
  if (known) console.warn(entry); else console.error(entry);
  return new Error(code);
}
/**
 * One mechanism, two products. Live Cards keeps its own records (live_card_photos, same columns and
 * the same three server actions), its own project and its own generator setting; the names are typed
 * once as the Create Card ones because their shapes are identical.
 */
export const PHOTO_SCOPE = {
  create_card: { functionId: 'greeting_cards.image', setting: 'cardPhotos', table: 'create_card_photos', reserve: 'reserve_create_card_photo', verify: 'verify_create_card_photo', finish: 'finish_create_card_photo' },
  live_card: { functionId: 'live_cards.start_image', setting: 'livePhotos', table: 'live_card_photos' as 'create_card_photos', reserve: 'reserve_live_card_photo' as 'reserve_create_card_photo', verify: 'verify_live_card_photo' as 'verify_create_card_photo', finish: 'finish_live_card_photo' as 'finish_create_card_photo' },
} as const;
export async function cardPhotoPolicy(product: PhotoProduct = 'create_card') {
  const { readGeneratorSettings } = await import('@/lib/admin/generators/settings.server');
  const { generatorOrder } = await import('@/lib/admin/generators/runtime.server');
  const scope = PHOTO_SCOPE[product];
  const settings = await readGeneratorSettings();
  const keys = await generatorOrder(scope.functionId, Object.keys(settings.generators));
  return keys.map(key => ({ key, ...(settings.generators[key]?.[scope.setting] ?? cardPhotoSettings(key)) }));
}
type PhotoOrder = { id: string; open: boolean };
const liveOrderColumns = 'id,deleted_at,purge_started_at,permanently_deleted_at,first_delivered_at';
const liveOpen = (o: { deleted_at: string | null; purge_started_at: string | null; permanently_deleted_at: string | null; first_delivered_at: string | null }) => !(o.deleted_at || o.purge_started_at || o.permanently_deleted_at || o.first_delivered_at);
/** A Live Cards project may not exist yet (it is created with its first photo or attempt package): null. */
export async function photoOrder(userId: string, sessionKey: string, product: PhotoProduct = 'create_card'): Promise<PhotoOrder | null> {
  if (product === 'live_card') {
    const { data, error } = await db.from('live_card_attempt_sessions').select(liveOrderColumns).eq('user_id', userId).eq('session_key', sessionKey).maybeSingle();
    if (error) throw new Error('order_not_found');
    return data ? { id: data.id, open: liveOpen(data) } : null;
  }
  const { data, error } = await db.from('user_card_attempt_sessions').select('id,closed_at,delivery_snapshot').eq('user_id', userId).eq('session_key', sessionKey).maybeSingle();
  if (error || !data) throw new Error('order_not_found');
  return { id: data.id, open: !(data.closed_at || data.delivery_snapshot) };
}
export async function photoOrderById(userId: string, orderId: string, product: PhotoProduct = 'create_card'): Promise<PhotoOrder> {
  if (product === 'live_card') {
    const { data, error } = await db.from('live_card_attempt_sessions').select(liveOrderColumns).eq('id', orderId).eq('user_id', userId).single();
    if (error) throw new Error('order_not_open');
    return { id: data.id, open: liveOpen(data) };
  }
  const { data, error } = await db.from('user_card_attempt_sessions').select('id,closed_at,delivery_snapshot').eq('id', orderId).eq('user_id', userId).single();
  if (error) throw new Error('order_not_open');
  return { id: data.id, open: !(data.closed_at || data.delivery_snapshot) };
}
export async function cardPhotoState(userId: string, sessionKey: string, product: PhotoProduct = 'create_card') {
  const order = await photoOrder(userId, sessionKey, product);
  const [models, result] = await Promise.all([cardPhotoPolicy(product), order ? db.from(PHOTO_SCOPE[product].table).select('id,face_count,verified_face_count,verified_at,storage_path,status').eq('order_id', order.id).eq('user_id', userId).eq('active', true).is('files_deleted_at', null).order('created_at') : null]);
  if (result?.error) throw new Error('photo_records_unavailable');
  const { signedCustomerUrl } = await import('@/lib/storage/customer-files.server');
  const versions = product==='create_card' && result?.data?.length ? await db.from('create_card_photos').select('id,verified_detector_version').eq('user_id',userId).in('id',result.data.map(p=>p.id)) : null;
  if(versions?.error) throw new Error('photo_records_unavailable');
  const photos: {id:string;faces:number;ready:boolean;url:string | null}[]=[];
  for(const p of result?.data ?? []) {
    let faces=p.verified_face_count ?? p.face_count, ready=p.status==='ready' && Boolean(p.verified_at);
    // Existing accepted photos are preserved and independently checked on the owner read.
    const needsUpgrade=product==='create_card' && versions?.data.find(v=>v.id===p.id)?.verified_detector_version!==CARD_FACE_DETECTOR_VERSION;
    if(p.status==='ready' && (!p.verified_at || needsUpgrade) && order?.open) {
      try { const {verifyCardPhoto}=await import('./photo-verification.server');faces=(await verifyCardPhoto(userId,p.id,product)).faces;ready=true; }
      catch(e) { ready=false;if(product==='create_card') photoFailure('verification',product,e,'photo_verification_failed',p.id); }
    }
    photos.push({id:p.id,faces,ready,url:p.status==='ready' ? await signedCustomerUrl('r2',p.storage_path,3600) : null});
  }
  const eligible = models.filter(m => m.references);
  return { photos, closed: order ? !order.open : false, maxPhotos: Math.max(0, ...eligible.map(m => m.maxPhotos)), maxFaces: Math.max(0, ...eligible.map(m => m.maxFaces)), withoutPhotos: models.some(m => m.withoutPhotos) };
}
export async function cardReferences(userId: string, sessionKey: string, ids: string[], product: PhotoProduct = 'create_card') {
  const order = await photoOrder(userId, sessionKey, product);
  if (order && !order.open) throw new Error('order_not_open');
  if (!ids.length) return { urls: [] as string[], faces: 0 };
  if (!order) throw new Error('photo_count_unverified');
  const { data, error } = await db.from(PHOTO_SCOPE[product].table).select('id,status,face_count,storage_path').eq('order_id', order.id).eq('user_id', userId).is('files_deleted_at', null).in('id', ids);
  // An accepted attempt may finish after a photo is removed from the editing list.
  if (error || data?.length !== ids.length || data.some(p => p.status !== 'ready')) throw new Error('photo_count_unverified');
  const { signedCustomerUrl, isOwnedCustomerKey } = await import('@/lib/storage/customer-files.server');
  const urls: string[] = [];
  let faces = 0;
  const { verifyCardPhoto } = await import('./photo-verification.server');
  for (const id of ids) {
    const p = data.find(p => p.id === id)!;
    if (!isOwnedCustomerKey(p.storage_path, userId, product, order.id)) throw new Error('photo_not_owned');
    const url = await signedCustomerUrl('r2', p.storage_path, 900);
    if (!url) throw new Error('photo_unavailable');
    const verified=await verifyCardPhoto(userId,p.id,product);
    urls.push(url); faces += verified.faces;
  }
  return { urls, faces };
}
export { acceptsCardPhotos };
