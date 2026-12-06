import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

// Called by the fixed managed "music-process" schedule; runtime flags still gate every paid submission.
export const Route = createFileRoute("/api/public/music-process")({
  server: { handlers: { POST: async ({ request }) => {
    const failure = await authenticateCronRequest(request);
    if (failure) return failure;
    const { processMusicCallback } = await import("@/lib/music/process-callback.server");
    return processMusicCallback("managed");
  } } },
});
