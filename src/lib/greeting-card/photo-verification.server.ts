import { decode } from 'jpeg-js';
import { supabaseAdmin as db } from '@/integrations/supabase/client.server';
import { getRequest } from '@tanstack/react-start/server';
import { countLocalFaces, loadFaceClassifier, FACE_MODEL_URL } from './face-count';
import { countCreateCardFaces, CARD_FACE_DETECTOR_VERSION } from './create-card-face-count';
import { cardPhotoPolicy, acceptsCardPhotos, PHOTO_SCOPE } from './photos.server';
import type { PhotoProduct } from './photo-scope';
export async function verifyCardPhoto(userId: string, id: string, product: PhotoProduct = 'create_card') {
  const scope=PHOTO_SCOPE[product];
  const { data: row,error }=await db.from(scope.table).select('id,order_id,storage_path,active,verified_sha256,verified_face_count').eq('id',id).eq('user_id',userId).is('files_deleted_at',null).maybeSingle();
  if(error || !row) throw new Error('photo_not_found');
  let version: number | null = null;
  if(product==='create_card') {
    const saved=await db.from('create_card_photos').select('verified_detector_version').eq('id',id).eq('user_id',userId).single();
    if(saved.error) throw new Error('photo_count_unverified');
    version=saved.data.verified_detector_version;
  }
  const { isOwnedCustomerKey }=await import('@/lib/storage/customer-files.server');
  if(!isOwnedCustomerKey(row.storage_path,userId,product,row.order_id)) throw new Error('photo_not_owned');
  const { storageFor }=await import('@/lib/storage/registry.server'); const storage=storageFor('primary');
  if(!storage) throw new Error('photo_unavailable');
  const info=await storage.head(row.storage_path);
  if(!info || info.sizeBytes<3 || info.sizeBytes>4*1024*1024) throw new Error('photo_resources');
  const bytes=await storage.readRange(row.storage_path,0,info.sizeBytes-1);
  if(bytes.length!==info.sizeBytes || bytes[0]!==255 || bytes[1]!==216 || bytes[2]!==255) throw new Error('photo_format');
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new Uint8Array(bytes))),b=>b.toString(16).padStart(2,'0')).join('');
  // Always check physical bytes; a replaced upload never inherits the old count.
  if(row.verified_sha256 && row.verified_sha256!==digest) throw new Error('photo_count_unverified');
  let faces: number;
  try {
    if(product==='create_card' && version===CARD_FACE_DETECTOR_VERSION && row.verified_face_count!==null) faces=row.verified_face_count;
    else {
      const image=decode(bytes,{useTArray:true,formatAsRGBA:true,tolerantDecoding:false,maxResolutionInMP:1.1,maxMemoryUsageInMB:32});
      const classify=await loadFaceClassifier(new URL(FACE_MODEL_URL,getRequest().url).href);
      // Removed references retain their historical counting contract; editing photographs upgrade once.
      faces=product==='create_card' && row.active ? countCreateCardFaces(image.data,image.width,image.height,classify) : countLocalFaces(image.data,image.width,image.height,classify);
    }
  } catch { throw new Error('photo_count_unverified'); }
  if(!faces) throw new Error('photo_no_faces');
  if(row.verified_face_count!==null && row.verified_face_count!==faces && !(product==='create_card' && row.active && version!==CARD_FACE_DETECTOR_VERSION)) throw new Error('photo_count_unverified');
  if(row.active) {
    const [models,others]=await Promise.all([cardPhotoPolicy(product),db.from(scope.table).select('id,face_count,verified_face_count').eq('order_id',row.order_id).eq('user_id',userId).eq('active',true).is('files_deleted_at',null)]);
    if(others.error) throw new Error('photo_count_unverified');
    const photos=others.data ?? [], total=photos.reduce((n,p)=>n+(p.id===id ? faces : (p.verified_face_count ?? p.face_count)),0);
    const model=models.find(m=>acceptsCardPhotos({...m,minPhotos:1},photos.length,total));
    if(!model) throw new Error('photo_limits');
    const saved=await db.rpc(product==='create_card' ? 'verify_create_card_photo_v2' : scope.verify,{_user:userId,_id:id,_faces:faces,_sha:digest,_max_photos:model.maxPhotos,_max_faces:model.maxFaces});
    if(saved.error) throw new Error(saved.error.message);
  } else if(!row.verified_sha256) throw new Error('photo_count_unverified');
  return {faces,sha256:digest};
}