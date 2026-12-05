import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

// Prepared callback only: no schedule is created or enabled by this task.
export const Route = createFileRoute("/api/public/music-process")({
  server: { handlers: { POST: async ({ request }) => {
    const failure = await authenticateCronRequest(request);
    if (failure) return failure;
    const { processMusicQueue } = await import("@/lib/music/process.server");
    const { processCardMp4Queue } = await import("@/lib/music/card-mp4.server");
    const { refreshMusicQueueSignal } = await import("@/lib/music/queue.server");
    try {
      // No global processing lease: operation claims and provider capacity are durable.
      const [music, mp4] = await Promise.allSettled([processMusicQueue(), processCardMp4Queue()]);
      const queue = await refreshMusicQueueSignal();
      return Response.json({ music: music.status === "fulfilled" ? music.value : { error: "music_processing_unavailable" }, mp4: mp4.status === "fulfilled" ? mp4.value : { error: "mp4_processing_unavailable" }, ...queue }, { headers: { "Cache-Control": "no-store" } });
    } catch { return Response.json({ error: "music_processing_unavailable" }, { status: 503 }); }
  } } },
});
