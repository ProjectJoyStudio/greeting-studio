import { createFileRoute } from '@tanstack/react-router';
export const Route=createFileRoute('/api/public/memory-book-storage-renewal')({server:{handlers:{POST:async ({request}) => {
 const {authenticateCronRequest}=await import('@/integrations/supabase/cron-auth');
 const denied=await authenticateCronRequest(request);
 if(denied) return denied;
 const {processStorageRenewals}=await import('@/lib/memory-book/auto-renewal.server');
 try { return Response.json(await processStorageRenewals(),{headers:{'cache-control':'no-store','x-storage-renewal':'v1'}}); }
 catch { return Response.json({error:'processing_failed'},{status:503}); }
}}}});
