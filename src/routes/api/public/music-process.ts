import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

// Called by the fixed managed "music-process" schedule; runtime flags still gate every paid submission.
export const Route = createFileRoute("/api/public/music-process")({
  server: { handlers: { POST: async ({ request }) => {
    const failure = await authenticateCronRequest(request);
    if (failure) return failure;
    const { processMusicQueue } = await import("@/lib/music/process.server");
    const { processCardMp4Queue } = await import("@/lib/music/card-mp4.server");
    const { refreshMusicQueueSignal, musicQueueHasWork, recordMusicCallback } = await import("@/lib/music/queue.server");
    try {
      if (!(await musicQueueHasWork())) { await recordMusicCallback("idle"); return Response.json({ idle: true }, { headers: { "Cache-Control": "no-store" } }); }
      // No global processing lease: operation claims and provider capacity are durable.
      const [music, mp4] = await Promise.allSettled([processMusicQueue(), processCardMp4Queue()]);
      const queue = await refreshMusicQueueSignal();
      await recordMusicCallback(`processed:${music.status === "fulfilled" ? music.value.processed : "error"}`);
      return Response.json({ music: music.status === "fulfilled" ? music.value : { error: "music_processing_unavailable" }, mp4: mp4.status === "fulfilled" ? mp4.value : { error: "mp4_processing_unavailable" }, ...queue }, { headers: { "Cache-Control": "no-store" } });
    } catch { await recordMusicCallback("error").catch(() => undefined); return Response.json({ error: "music_processing_unavailable" }, { status: 503 }); }
  } } },
});
