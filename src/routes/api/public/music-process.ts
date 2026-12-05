import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

// Prepared callback only: no schedule is created or enabled by this task.
export const Route = createFileRoute("/api/public/music-process")({
  server: { handlers: { POST: async ({ request }) => {
    const failure = await authenticateCronRequest(request);
    if (failure) return failure;
    const { processMusicQueue } = await import("@/lib/music/process.server");
    const { processCardMp4Queue } = await import("@/lib/music/card-mp4.server");
    try {
      const music = await processMusicQueue();
      const mp4 = await processCardMp4Queue();
      return Response.json({ music, mp4 }, { headers: { "Cache-Control": "no-store" } });
    }
    catch { return Response.json({ error: "music_processing_unavailable" }, { status: 503 }); }
  } } },
});
