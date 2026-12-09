// Scheduled background job: finishes starting scenes and final films of
// personal video greetings whose creators have already left the page.
// Authorised by a service-only scheduler credential (pvg_dispatch_config),
// never by the public browser key.
import { createFileRoute } from "@tanstack/react-router";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export const Route = createFileRoute("/api/public/pvg-reconcile")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { verifySchedulerRequest } = await import("@/lib/scheduler/auth.server");
        if (!(await verifySchedulerRequest(request, "pvg_dispatch_config")))
          return json({ error: "unauthorized" }, 401);
        const { reconcilePendingScenes } = await import("@/lib/personal-video/pvg.server");
        const { reconcilePendingVideos } = await import(
          "@/lib/personal-video/video-render.server"
        );
        // Scenes that waited for a free generator are sent first, then all are checked.
        let queued = {};
        try {
          const { dispatchQueuedScenes } = await import("@/lib/personal-video/scene-submission.server");
          queued = await dispatchQueuedScenes(10);
        } catch (err) {
          console.error("Queued starting scenes could not be dispatched in this sweep.", err);
        }
        const result = await reconcilePendingScenes(40);
        const videos = await reconcilePendingVideos(20);
        // Small, bounded housekeeping that only finishes what is already decided:
        // removals postponed while a film needed the file, and temporary voice
        // recordings whose listening check has an outcome or never started.
        // Both check the owner's pvg_new_cleanup_enabled switch themselves and
        // do nothing ("paused") while it is off.
        const housekeeping: Record<string, unknown> = {};
        try {
          const { completeDeferredPvgRemovals } = await import("@/lib/personal-video/storage.server");
          housekeeping["deferredRemovals"] = await completeDeferredPvgRemovals(10);
        } catch (err) {
          console.error("Postponed file removals could not be continued in this sweep.", err);
        }
        try {
          const { sweepListeningSamples } = await import("@/lib/personal-video/voice/transcribe-job.server");
          housekeeping["listeningSamples"] = await sweepListeningSamples(10);
        } catch (err) {
          console.error("Temporary voice recordings could not be tidied in this sweep.", err);
        }
        return json({ ok: true, ...result, ...videos, ...queued, ...housekeeping });
      },
    },
  },
});
