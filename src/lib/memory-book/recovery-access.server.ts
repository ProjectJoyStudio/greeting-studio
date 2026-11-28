/** Service-only read after the caller has established owner/share authorization. */
export async function lifecycleAccess(bookId:string):Promise<{allowed:boolean;expiresAt:string|null;state:string}> {
 const {supabaseAdmin:db}=await import('@/integrations/supabase/client.server');
 const {data,error}=await db.rpc('memory_book_lifecycle_access',{_book:bookId});
 if(error) throw new Error('lifecycle_unavailable');
 const r=data as {allowed?:boolean;expires_at?:string|null;state?:string}|null;
 return {allowed:r?.allowed===true,expiresAt:r?.expires_at ?? null,state:r?.state ?? 'active'};
}
