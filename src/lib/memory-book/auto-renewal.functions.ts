import { createServerFn } from '@tanstack/react-start';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { z } from 'zod';
import type { AutoRenewal, RenewalEvent } from './auto-renewal';
const bookSchema = z.object({ bookId: z.string().uuid() });
export const getAutoRenewal = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth])
 .inputValidator(bookSchema).handler(async ({ data, context }): Promise<{ renewal: AutoRenewal | null; events: RenewalEvent[]; balance: number; eligible: boolean }> => {
  const { data: book, error: bookError } = await context.supabase.from('memory_book_projects').select('status,retention_expires_at').eq('id',data.bookId).eq('user_id',context.userId).maybeSingle();
  if(bookError || !book) throw new Error('not_found');
  const [pref,events,wallet,purchases] = await Promise.all([
    context.supabase.from('memory_book_auto_renewals').select('*').eq('book_id',data.bookId).eq('user_id',context.userId).maybeSingle(),
    context.supabase.from('memory_book_renewal_events').select('*').eq('book_id',data.bookId).eq('user_id',context.userId).order('created_at',{ascending:false}).limit(30),
    context.supabase.from('credit_wallets').select('balance,purchased_balance,reserved').eq('user_id',context.userId).maybeSingle(),
    context.supabase.from('memory_book_storage_purchases').select('id').eq('book_id',data.bookId).eq('user_id',context.userId).eq('service','completed').gt('credits',0).gt('new_expires_at',new Date().toISOString()).limit(1),
  ]);
  if(pref.error || events.error || wallet.error || purchases.error) throw new Error('renewal_read_failed');
  return { renewal:pref.data,events:events.data ?? [], balance:Math.max(0,(wallet.data?.balance ?? 0)+(wallet.data?.purchased_balance ?? 0)-(wallet.data?.reserved ?? 0)),eligible:book.status==='completed' && Date.parse(book.retention_expires_at ?? '')>Date.now() && (purchases.data?.length ?? 0)>0 };
 });
export const saveAutoRenewal = createServerFn({ method:'POST' }).middleware([requireSupabaseAuth])
 .inputValidator(bookSchema.extend({ enabled:z.boolean(),offerCode:z.string().max(50),price:z.number().int().min(0).max(100000),confirmed:z.boolean(),version:z.string().uuid() }))
 .handler(async ({data,context}) => {
  const {data:book} = await context.supabase.from('memory_book_projects').select('id,status').eq('id',data.bookId).eq('user_id',context.userId).maybeSingle();
  if(!book) return {ok:false,error:'not_found'};
  let verified=false;
  if(data.enabled) {
   if(!data.confirmed) return {ok:false,error:'consent_required'};
   const {verifyCompletedBookAssets} = await import('./offline-export.functions');
   try { verified=(await verifyCompletedBookAssets(data.bookId,context.userId)).ok; } catch { return {ok:false,error:'assets_unavailable'}; }
  }
  const {supabaseAdmin} = await import('@/integrations/supabase/client.server');
  const {data:result,error} = await supabaseAdmin.rpc('save_memory_book_auto_renewal',{_user:context.userId,_book:data.bookId,_enabled:data.enabled,_offer:data.offerCode,_price:data.price,_confirm:data.confirmed,_version:data.version,_assets_verified:verified});
  if(error) throw new Error('renewal_save_failed');
  const row=result as {ok:boolean;error?:string};
  return row;
 });
export const getAutoRenewalAdmin = createServerFn({method:'POST'}).middleware([requireSupabaseAuth])
 .inputValidator(bookSchema).handler(async ({data,context}) => {
  const {data:allowed}=await context.supabase.rpc('is_full_admin',{_user_id:context.userId});
  if(allowed!==true) throw new Error('forbidden');
  const [r,e]=await Promise.all([context.supabase.from('memory_book_auto_renewals').select('*').eq('book_id',data.bookId).maybeSingle(),context.supabase.from('memory_book_renewal_events').select('*').eq('book_id',data.bookId).order('created_at',{ascending:false}).limit(50)]);
  if(r.error || e.error) throw new Error('renewal_read_failed');
  return {renewal:r.data,events:e.data ?? []};
 });
export const listStorageNotifications = createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).handler(async ({context}) => {
 const {data,error}=await context.supabase.from('notification_jobs').select('id,notification_type,payload,created_at,read_at').eq('user_id',context.userId).eq('channel','in_app').eq('status','delivered').order('created_at',{ascending:false}).limit(100);
 if(error) throw new Error('notifications_read_failed');
 return {notifications:data ?? []};
});
export const markStorageNotificationRead = createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator(z.object({id:z.string().uuid()})).handler(async ({data,context}) => {
 const {error}=await context.supabase.rpc('read_memory_book_notice',{_id:data.id});
 if(error) throw new Error('notification_read_failed');
 return {ok:true};
});
