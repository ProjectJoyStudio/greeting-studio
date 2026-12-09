// Background dispatcher of the shared generation queue: sends waiting jobs of
// every product to a generator as places free up, with no customer page open.
// Authorised only by the service-only scheduler secret (generator_queue_config)
// and only while that configuration is switched on. Nothing calls this address
// until the owner approves a schedule.
import { createFileRoute } from "@tanstack/react-router";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export const Route = createFileRoute("/api/public/generation-queue")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { verifySchedulerRequest } = await import("@/lib/scheduler/auth.server");
        if (!(await verifySchedulerRequest(request, "generator_queue_config")))
          return json({ error: "unauthorized" }, 401);
        const { processGenerationQueue } = await import("@/lib/generation-queue/queue.server");
        try {
          return json({ ok: true, ...(await processGenerationQueue()) });
        } catch {
          return json({ ok: false, error: "queue_unavailable" }, 503);
        }
      },
    },
  },
});
