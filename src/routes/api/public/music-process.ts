import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

// Prepared callback only: no schedule is created or enabled by this task.
export const Route = createFileRoute("/api/public/music-process")({
  server: { handlers: { POST: async ({ request }) => {
    const failure = await authenticateCronRequest(request);
    if (failure) return failure;
    const { processMusicQueue } = await import("@/lib/music/process.server");
    const { processCardMp4Queue } = await import("@/lib/music/card-mp4.server");
    const { musicDb } = await import("@/lib/music/operations.server");
    const db = await musicDb();
    const token = crypto.randomUUID();
    const claim = await db.rpc("claim_music_queue", { _token: token });
    if (claim.error) return Response.json({ error: "music_queue_unavailable" }, { status: 503 });
    if (claim.data !== true) return Response.json({ busy: true }, { status: 202 });
    try {
      const music = await processMusicQueue();
      const mp4 = await processCardMp4Queue();
      const [audio, videos] = await Promise.all([
        db.from("music_generation_operations").select("next_attempt_at").in("status", ["queued", "submitting", "processing", "saving"]).order("next_attempt_at").limit(1),
        db.from("create_card_mp4_jobs").select("next_attempt_at").in("status", ["queued", "submitting", "processing", "verifying"]).order("next_attempt_at").limit(1),
      ]);
      if (audio.error || videos.error) throw new Error("music_queue_unavailable");
      const next = [...audio.data, ...videos.data].map(row => row.next_attempt_at).sort()[0] ?? null;
      return Response.json({ music, mp4, pending: next !== null, nextAttemptAt: next }, { headers: { "Cache-Control": "no-store" } });
    }
    catch { return Response.json({ error: "music_processing_unavailable" }, { status: 503 }); }
    finally { await db.from("music_runtime_state").update({ processing_lease_token: null, processing_lease_until: null }).eq("id", true).eq("processing_lease_token", token); }
  } } },
});
