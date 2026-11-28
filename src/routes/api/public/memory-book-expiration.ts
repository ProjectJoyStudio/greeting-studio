import { createFileRoute } from '@tanstack/react-router';
import { authenticateCronRequest } from '@/integrations/supabase/cron-auth';
export const Route=createFileRoute('/api/public/memory-book-expiration')({server:{handlers:{POST:async({request})=>{
 const denied=await authenticateCronRequest(request);if(denied)return denied;
 const {processBookExpiration}=await import('@/lib/memory-book/recovery.server');
 return Response.json(await processBookExpiration());
}}}});
