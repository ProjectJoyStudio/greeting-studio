import { createServerFn } from '@tanstack/react-start';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { z } from 'zod';
import { recoveryBookInput,restorationInput } from './recovery';
export const getRecoveryCustomer=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).handler(async({context})=>{
 const {supabaseAdmin:db}=await import('@/integrations/supabase/client.server');
 const [r,s]=await Promise.all([context.supabase.from('memory_book_recovery').select('*').eq('user_id',context.userId).eq('state','reserve').order('reserve_until'),db.from('memory_book_recovery_settings').select('restoration_enabled,restoration_credits').single()]);
 if(r.error || s.error)throw new Error('recovery_read_failed');return {books:r.data ?? [],settings:s.data};
});
export const restoreMemoryBook=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator(restorationInput).handler(async({data,context})=>{
 const {data:book}=await context.supabase.from('memory_book_projects').select('id').eq('id',data.bookId).eq('user_id',context.userId).maybeSingle();if(!book)return {ok:false,error:'not_found'};
 const {supabaseAdmin:db}=await import('@/integrations/supabase/client.server');
 const {data:result,error}=await db.rpc('begin_memory_book_restoration',{_user:context.userId,_book:data.bookId,_key:data.requestKey,_offer:data.offerCode,_fee:data.fee,_storage:data.storagePrice,_confirm:data.confirmed});
 if(error)throw new Error('restoration_failed');
 const p=result as {ok:boolean;error?:string;operation_id?:string;state?:string;result?:{ok:boolean}};
 if(!p.ok || !p.operation_id)return {ok:false,error:p.error ?? 'failed'};
 if(p.state==='completed')return {ok:true};
 let verified=false;
 try{const {verifyRecoveryBook}=await import('./recovery.server');verified=await verifyRecoveryBook(data.bookId,context.userId);}catch{verified=false;}
 const {data:finished,error:finishError}=await db.rpc('finish_memory_book_restoration',{_operation:p.operation_id,_verified:verified});
 if(finishError)throw new Error('restoration_failed');return finished as {ok:boolean;error?:string};
});
async function assertAdmin(context:{supabase:{rpc:Function};userId:string}){const {data}=await context.supabase.rpc('is_full_admin',{_user_id:context.userId});if(data!==true)throw new Error('forbidden');}
export const getRecoveryAdmin=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).handler(async({context})=>{
 await assertAdmin(context);
 const {supabaseAdmin:db}=await import('@/integrations/supabase/client.server');
 const [b,s,e,o,p]=await Promise.all([db.from('memory_book_recovery').select('*').order('updated_at',{ascending:false}).limit(100),db.from('memory_book_recovery_settings').select('*').single(),db.from('memory_book_recovery_events').select('*').order('created_at',{ascending:false}).limit(100),db.from('memory_book_deletion_objects').select('*').limit(500),db.from('memory_book_recovery_protections').select('*')]);
 if(b.error || s.error || e.error || o.error || p.error)throw new Error('recovery_read_failed');
 const {data:completed,error}=await db.from('memory_book_projects').select('id,user_id,status,retention_expires_at,storage_version').eq('status','completed').limit(100);
 if(error)throw new Error('recovery_read_failed');
 const books=await Promise.all((completed ?? []).map(async book=>{const {lifecycleAccess}=await import('./recovery-access.server');const access=await lifecycleAccess(book.id);return {...book,effective_expires_at:access.expiresAt,recovery:b.data?.find(r=>r.book_id===book.id) ?? null,permanentlyProtected:p.data?.some(r=>r.book_id===book.id) ?? false};}));
 return {books,settings:s.data,events:e.data ?? [],objects:o.data ?? []};
});
export const saveRecoverySettings=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator(z.object({version:z.number().int(),fee:z.number().int().min(1).max(100000).nullable(),restoration:z.boolean(),reserve:z.boolean(),deletion:z.boolean(),paused:z.boolean(),reason:z.string().trim().min(3).max(500),confirmation:z.string().max(100)})).handler(async({data,context})=>{
 const {error}=await context.supabase.rpc('admin_save_memory_book_recovery',{_version:data.version,_fee:data.fee as never,_restoration:data.restoration,_reserve:data.reserve,_deletion:data.deletion,_paused:data.paused,_reason:data.reason,_confirmation:data.confirmation});if(error)throw new Error('settings_save_failed');return {ok:true};
});
export const protectRecoveryBook=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator(recoveryBookInput.extend({protected:z.boolean(),approved:z.boolean(),reason:z.string().trim().min(3).max(500)})).handler(async({data,context})=>{
 const {error}=await context.supabase.rpc('admin_protect_memory_book',{_book:data.bookId,_protected:data.protected,_approved:data.approved,_reason:data.reason});if(error)throw new Error('protection_failed');return {ok:true};
});
