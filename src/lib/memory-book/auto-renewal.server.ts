// Only this private processor verifies files and invokes the transactional debit.
export async function processStorageRenewals() {
 const {supabaseAdmin:db}=await import('@/integrations/supabase/client.server');
 const {error:noticeError}=await db.rpc('memory_book_storage_reminders');
 if(noticeError) throw new Error('reminder_processing_failed');
 const {data:rows,error}=await db.from('memory_book_auto_renewals').select('*').eq('enabled',true).lt('attempts',3).lte('next_attempt_at',new Date().toISOString()).order('next_attempt_at').limit(10);
 if(error) throw new Error('renewal_queue_failed');
 let renewed=0,attention=0;
 for(const r of rows ?? []) {
  if(!r.cycle_end || !r.consent_version) continue;
  let verified=false;
  // Read-only validation; never transfer or delete objects.
  try { const {lifecycleAccess}=await import('./recovery-access.server');const access=await lifecycleAccess(r.book_id);if(access.state==='active'){ const {verifyCompletedBookAssets}=await import('./offline-export.functions'); verified=(await verifyCompletedBookAssets(r.book_id,r.user_id,{recoveryVerification:true})).ok; } } catch { verified=false; }
  const {data:result,error:rpcError}=await db.rpc('renew_memory_book_storage',{_book:r.book_id,_cycle:r.cycle_end,_version:r.consent_version,_assets_verified:verified});
  if(rpcError) {
   console.error('[memory-book-renewal] transaction failed',r.book_id);
   const {error:recordError}=await db.rpc('record_memory_book_renewal_failure',{_book:r.book_id,_cycle:r.cycle_end,_version:r.consent_version});
   if(recordError) throw new Error('renewal_failure_record_failed');
   attention++; continue;
  }
  const outcome=result as {ok?:boolean;repeated?:boolean};
  if(outcome.ok && !outcome.repeated) renewed++; else if(!outcome.ok) attention++;
 }
 return {checked:rows?.length ?? 0,renewed,attention};
}
