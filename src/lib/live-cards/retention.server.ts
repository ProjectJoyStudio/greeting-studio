// One lifecycle per attempt-session; session_key is NOT the music order UUID.
export async function liveOrder(userId: string, sessionId: string | null) {
  if (!sessionId) return null;
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const r = await supabaseAdmin.from('live_card_attempt_sessions').select('*').eq('user_id', userId).eq('session_key', sessionId).maybeSingle();
  if (r.error) throw new Error(r.error.message);
  return r.data;
}
export async function readLiveRetentionHours(kind: 'completed' | 'deleted') {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const r = await supabaseAdmin.rpc('live_retention_hours', { _kind: kind });
  if (r.error || !Number.isInteger(r.data)) throw new Error('retention_unavailable');
  return r.data;
}
export async function changeLiveTrash(userId: string, sessionId: string | null, actor: string, restore: boolean) {
  if (!sessionId) throw new Error('order_relationship_missing');
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const r = await supabaseAdmin.rpc('change_live_order_trash', { _user: userId, _session: sessionId, _actor: actor, _restore: restore });
  if (r.error) throw new Error(r.error.message);
  return { ok: true as const };
}
export async function changeAnimationTrash(animationId: string, actor: string, restore: boolean, owner?: string) {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const r = await supabaseAdmin.from('live_card_animations').select('user_id,session_id').eq('id', animationId).maybeSingle();
  if (r.error || !r.data || (owner && r.data.user_id !== owner)) throw new Error('animation_not_found');
  if(restore)return restoreLiveMedia("live_animation",animationId,r.data.user_id,r.data.session_id,actor);
  return changeLiveTrash(r.data.user_id, r.data.session_id, actor, false);
}
export async function liveLifecycleSummary(userId: string, sessionId: string | null) {
  const order = await liveOrder(userId, sessionId);
  if (!order) return null;
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const r = await supabaseAdmin.from('cleanup_operations').select('status,last_error').eq('entity_type', 'live_order').eq('entity_id', order.id).maybeSingle();
  if (r.error) throw new Error(r.error.message);
  return { orderId: order.id, sessionId, status: order.permanently_deleted_at ? 'physically_deleted' : order.purge_started_at ? 'purging' : order.deleted_at ? 'recoverable' : order.first_delivered_at ? 'delivered' : order.lifecycle_version === 0 ? 'legacy' : 'unfinished', firstDeliveredAt: order.first_delivered_at, retentionDeadline: order.retention_deadline, deletedAt: order.deleted_at, recoveryDeadline: order.recovery_deadline, recoveryHoldUntil: order.recovery_hold_until, physicalDeletion: r.data?.status ?? 'not_started', deletionError: r.data?.last_error ?? null };
}
export async function liveStoredFileSummary(bucket:string|null,key:string|null):Promise<import('@/lib/admin/user-live-cards.functions').AdminLiveStorageFile[]> {
  if(!bucket || !key)return [];
  const base={role:'source' as const,provider:bucket,object_key:key,r2_status:null,b2_status:null,size_bytes:null,checksum_match:null,b2_verified_at:null,b2_error:null};
  if(bucket!=='r2')return [base];
  const {supabaseAdmin}=await import('@/integrations/supabase/client.server');
  const r=await supabaseAdmin.from('storage_placements').select('provider,status,size_bytes,checksum,verified_at,last_error').eq('object_key',key);
  if(r.error)throw new Error(r.error.message);
  const a=r.data.find(p=>p.provider==='r2'),b=r.data.find(p=>p.provider==='b2');
  return [{...base,r2_status:a?.status ?? 'missing_record',b2_status:b?.status ?? 'not_started',size_bytes:a?.size_bytes ?? null,checksum_match:a?.checksum && b?.checksum ? a.checksum===b.checksum : null,b2_verified_at:b?.verified_at ?? null,b2_error:b?.last_error ?? null}];
}
export async function reserveLiveWrite(userId:string,sessionId:string|null) {
 if(!sessionId)throw new Error('session_required');
 const {supabaseAdmin}=await import('@/integrations/supabase/client.server');
 const r=await supabaseAdmin.rpc('reserve_live_order_write',{_user:userId,_session:sessionId});
 if(r.error)throw new Error(r.error.message);
}
export async function restoreLiveMedia(kind:'live_card'|'live_animation',id:string,userId:string,sessionId:string|null,actor:string) {
 const s=await liveOrder(userId,sessionId);
 if(s?.lifecycle_version===1)return changeLiveTrash(userId,sessionId,actor,true);
 const {supabaseAdmin}=await import('@/integrations/supabase/client.server');
 const r=await supabaseAdmin.rpc('restore_legacy_live_media',{_actor:actor,_kind:kind,_id:id});
 if(r.error)throw new Error(r.error.message);
 return {ok:true as const};
}
