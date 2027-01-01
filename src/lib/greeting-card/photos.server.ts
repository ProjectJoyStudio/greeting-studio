import { supabaseAdmin as db } from '@/integrations/supabase/client.server';
import { acceptsCardPhotos, cardPhotoSettings } from './photo-settings';
export async function cardPhotoPolicy() {
  const { readGeneratorSettings } = await import('@/lib/admin/generators/settings.server');
  const { generatorOrder } = await import('@/lib/admin/generators/runtime.server');
  const settings = await readGeneratorSettings();
  const keys = await generatorOrder('greeting_cards.image', Object.keys(settings.generators));
  return keys.map(key => ({ key, ...(settings.generators[key]?.cardPhotos ?? cardPhotoSettings(key)) }));
}
export async function photoOrder(userId: string, sessionKey: string) {
  const { data, error } = await db.from('user_card_attempt_sessions').select('id,closed_at,delivery_snapshot').eq('user_id', userId).eq('session_key', sessionKey).maybeSingle();
  if (error || !data) throw new Error('order_not_found');
  return data;
}
export async function cardPhotoState(userId: string, sessionKey: string) {
  const order = await photoOrder(userId, sessionKey);
  const [models, result] = await Promise.all([cardPhotoPolicy(), db.from('create_card_photos').select('id,face_count,verified_face_count,verified_at,storage_path,status').eq('order_id', order.id).eq('user_id', userId).eq('active', true).is('files_deleted_at', null).order('created_at')]);
  if (result.error) throw new Error('photo_records_unavailable');
  const { signedCustomerUrl } = await import('@/lib/storage/customer-files.server');
  const photos: {id:string;faces:number;ready:boolean;url:string | null}[]=[];
  for(const p of result.data ?? []) {
    let faces=p.verified_face_count ?? p.face_count, ready=p.status==='ready' && Boolean(p.verified_at);
    // Existing accepted photos are preserved and independently checked on the owner read.
    if(p.status==='ready' && !p.verified_at && !order.closed_at && !order.delivery_snapshot) {
      try { const {verifyCardPhoto}=await import('./photo-verification.server');faces=(await verifyCardPhoto(userId,p.id)).faces;ready=true; } catch { ready=false; }
    }
    photos.push({id:p.id,faces,ready,url:p.status==='ready' ? await signedCustomerUrl('r2',p.storage_path,3600) : null});
  }
  const eligible = models.filter(m => m.references);
  return { photos, closed: Boolean(order.closed_at || order.delivery_snapshot), maxPhotos: Math.max(0, ...eligible.map(m => m.maxPhotos)), maxFaces: Math.max(0, ...eligible.map(m => m.maxFaces)), withoutPhotos: models.some(m => m.withoutPhotos) };
}
export async function cardReferences(userId: string, sessionKey: string, ids: string[]) {
  const order = await photoOrder(userId, sessionKey);
  if (order.closed_at || order.delivery_snapshot) throw new Error('order_not_open');
  if (!ids.length) return { urls: [] as string[], faces: 0 };
  const { data, error } = await db.from('create_card_photos').select('id,status,face_count,storage_path').eq('order_id', order.id).eq('user_id', userId).is('files_deleted_at', null).in('id', ids);
  // An accepted attempt may finish after a photo is removed from the editing list.
  if (error || data?.length !== ids.length || data.some(p => p.status !== 'ready')) throw new Error('photo_count_unverified');
  const { signedCustomerUrl, isOwnedCustomerKey } = await import('@/lib/storage/customer-files.server');
  const urls: string[] = [];
  let faces = 0;
  const { verifyCardPhoto } = await import('./photo-verification.server');
  for (const id of ids) {
    const p = data.find(p => p.id === id)!;
    if (!isOwnedCustomerKey(p.storage_path, userId, 'create_card', order.id)) throw new Error('photo_not_owned');
    const url = await signedCustomerUrl('r2', p.storage_path, 900);
    if (!url) throw new Error('photo_unavailable');
    const verified=await verifyCardPhoto(userId,p.id);
    urls.push(url); faces += verified.faces;
  }
  return { urls, faces };
}
export { acceptsCardPhotos };
