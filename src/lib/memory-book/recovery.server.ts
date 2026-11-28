import type { Database } from '@/integrations/supabase/types';
import { exactBookKey,deletionRetry } from './recovery';
import { storageFor } from '@/lib/storage/registry.server';
import { readPlatformState } from '@/lib/storage/platform-state.server';
import { deleteExactObjectVersions } from '@/lib/storage/transfer.server';
import { writePlacement } from '@/lib/storage/backup.server';
import { storageOperation } from './storage-package.server';
async function database(){const {supabaseAdmin}=await import('@/integrations/supabase/client.server');return supabaseAdmin;}
/** Read-only verification; B2-only copies require the existing explicit emergency/recovery workflow. */
export async function verifyRecoveryBook(bookId:string,userId:string) {
 const op=await storageOperation(bookId);
 if(op && op.user_id!==userId) return false;
 if(op?.activated_at) {
  const manifest=op.manifest as Array<{target:string;checksum?:string;sizeBytes?:number;shared?:boolean}>;
  if(!manifest.length) return false;
  for(const a of manifest) {
   if(!a.checksum || !a.sizeBytes) return false;
   for(const role of ['primary','backup'] as const) {
    const adapter=storageFor(role);if(!adapter) return false;
    const d=await adapter.digest(a.target);
    if(d.checksum!==a.checksum || d.sizeBytes!==a.sizeBytes) return false;
   }
  }
 }
 const {verifyCompletedBookAssets}=await import('./offline-export.functions');
 return (await verifyCompletedBookAssets(bookId,userId,{recoveryVerification:true})).ok;
}
export async function deleteExpiredBook(bookId:string) {
 const db=await database(),token=crypto.randomUUID();
 const claim=async()=>{const {data,error}=await db.rpc('claim_memory_book_expiration_delete',{_book:bookId,_token:token});if(error)throw new Error('claim_failed');return data as {ok:boolean;dry_run?:boolean;user_id?:string;error?:string};};
 const locked=await claim();
 if(!locked.ok || locked.dry_run || !locked.user_id)return locked;
 const userId=locked.user_id,prefix=`users/${userId}/memory-book/${bookId}/`;
 const fenced=async(patch:Database['public']['Tables']['memory_book_recovery']['Update'])=>{const {data,error}=await db.from('memory_book_recovery').update(patch).eq('book_id',bookId).eq('lease_token',token).gt('lease_until',new Date().toISOString()).select('book_id').maybeSingle();if(error || !data)throw new Error('lease_lost');};
 try {
  const primary=storageFor('primary'),backup=storageFor('backup');
  if(!primary?.listKeys || !backup?.listKeys)throw new Error('listing_unavailable');
  const {data:placements,error}=await db.from('storage_placements').select('object_key,user_id,project_id').like('object_key',`${prefix}%`);
  if(error)throw new Error('inventory_failed');
  const {data:old}=await db.from('memory_book_deletion_objects').select('object_key,provider,state').eq('book_id',bookId);
  const inventory=[...new Set([...(await primary.listKeys(prefix)),...(await backup.listKeys(prefix)),...(placements ?? []).map(p=>p.object_key),...(old ?? []).map(p=>p.object_key)])];
  if(inventory.some(k=>!exactBookKey(userId,bookId,k)) || (placements ?? []).some(p=>p.user_id && p.user_id!==userId || p.project_id && p.project_id!==bookId))throw new Error('ownership_invalid');
  for(const key of inventory){const {data,error}=await db.rpc('memory_book_recovery_dependencies',{_book:bookId,_key:key});if(error || data!==0)throw new Error('dependency_review');}
  await fenced({inventory,inventory_ready:true});
  let processed=0;
  const physical=new Set([...(await primary.listKeys(prefix)),...(await backup.listKeys(prefix))]);
  const pending=inventory.filter(k=>physical.has(k) || !['r2','b2'].every(provider=>old?.some(o=>o.object_key===k && o.provider===provider && o.state==='verified_absent')));
  for(const key of pending.slice(0,10)) {
   for(const adapter of [primary,backup]) {
    if((await readPlatformState('global',true)).mode!=='normal')throw new Error('emergency');
    const check=await claim();if(!check.ok || check.dry_run)throw new Error(check.error ?? 'paused');
    const {data:refs,error:refsError}=await db.rpc('memory_book_recovery_dependencies',{_book:bookId,_key:key});if(refsError || refs!==0)throw new Error('dependency_review');
    const versions=await adapter.listVersions(key);
    const {error:intentError}=await db.from('memory_book_deletion_objects').upsert({book_id:bookId,object_key:key,provider:adapter.id,state:'intent',versions:versions.map(v=>v.versionId),last_error:null});
    if(intentError)throw new Error('intent_failed');
    await deleteExactObjectVersions(adapter,key);
    // Independent current-object/version listings as well as the adapter's HEAD/check.
    if((await adapter.listKeys?.(prefix))?.includes(key))throw new Error('delete_not_confirmed');
    await writePlacement(key,adapter.id,{role:adapter.id==='r2'?'primary':'backup',status:'deleted',lastError:null,verifiedAt:null});
    const {error:auditError}=await db.from('memory_book_deletion_objects').update({state:'verified_absent',verified_at:new Date().toISOString(),last_error:null}).eq('book_id',bookId).eq('object_key',key).eq('provider',adapter.id);
    if(auditError)throw new Error('audit_failed');
   }
   processed++;
  }
  const remaining=[...new Set([...(await primary.listKeys(prefix)),...(await backup.listKeys(prefix))])];
  if(remaining.length){await fenced({lease_token:null,lease_until:null,next_attempt_at:new Date().toISOString()});return {ok:true,pending:true,processed};}
  const recheck=await claim();if(!recheck.ok || recheck.dry_run)throw new Error('finalization_paused');
  const {data:done,error:finalError}=await db.rpc('finish_memory_book_expiration_delete',{_book:bookId,_token:token});
  if(finalError || !done)throw new Error('finalization_not_verified');
  return {ok:true,deleted:true,processed};
 }catch(e){
  const message=(e instanceof Error?e.message:'storage_failed').slice(0,200);
  const {data:r}=await db.from('memory_book_recovery').select('attempts').eq('book_id',bookId).maybeSingle();
  const attempts=Math.min(6,(r?.attempts ?? 0)+1),retry=deletionRetry(message,attempts);
  await fenced({state:retry.review?'review':'deleting',attempts,last_error:message,next_attempt_at:retry.review?null:new Date(Date.now()+retry.delay).toISOString(),lease_token:null,lease_until:null});
  await db.from('memory_book_deletion_objects').update({state:retry.review?'not_verified':'retry',last_error:message}).eq('book_id',bookId).eq('state','intent');
  await db.from('memory_book_recovery_events').insert({book_id:bookId,user_id:userId,kind:retry.review?'deletion_review':'deletion_retry',details:{error:message,attempts}});
  return {ok:false,error:message,review:retry.review};
 }
}
export async function processBookExpiration(){
 const db=await database();
 const {data:books,error}=await db.from('memory_book_projects').select('id').eq('status','completed').lte('retention_expires_at',new Date().toISOString()).order('retention_expires_at').limit(100);
 if(error)throw new Error('expiration_queue_failed');
 const outcomes=[];
 for(const b of books ?? []) {const {data,error}=await db.rpc('enter_memory_book_reserve',{_book:b.id});if(error)throw new Error('expiration_transition_failed');outcomes.push(data);}
 const {data:reserves,error:reserveError}=await db.from('memory_book_recovery').select('book_id,user_id,reserve_until,state').in('state',['reserve','deleting']).order('reserve_until').limit(100);
 if(reserveError)throw new Error('reserve_queue_failed');
 const deletion=[];
 for(const r of reserves ?? []){
  if(!r.reserve_until)continue;
  const left=Date.parse(r.reserve_until)-Date.now();
  if(left>0 && left<=7*86400000){const days=left<=3*86400000?3:7;await db.rpc('memory_book_renewal_notice',{_user:r.user_id,_book:r.book_id,_kind:'reserve_ending',_key:`${r.book_id}:${r.reserve_until}:reserve:${days}`,_extra:{days,reserve_until:r.reserve_until}});}
  if(left<=0 && deletion.length<2)deletion.push(await deleteExpiredBook(r.book_id));
 }
 const result={version:'recovery-v1',checked:books?.length ?? 0,outcomes,deletion};
 console.info('[memory-book-expiration]',JSON.stringify(result));return result;
}
