// Background dispatcher of the shared generation queue: sends waiting jobs of
// every product to a generator as places free up, with no customer page open.
// Authorised only while generator_queue_config is switched on, and only by its
// service-only scheduler secret or by the platform's managed schedule credential
// (the one "generation-queue" schedule, once a minute). Overlapping calls are
// safe: claim_generator_jobs hands each job to one run only.
import { createFileRoute } from "@tanstack/react-router";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export const Route = createFileRoute("/api/public/generation-queue")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { verifySchedulerRequest, verifyManagedSchedulerRequest } = await import("@/lib/scheduler/auth.server");
        const allowed =
          (await verifySchedulerRequest(request, "generator_queue_config")) ||
          (await verifyManagedSchedulerRequest(request, "generator_queue_config"));
        if (!allowed) return json({ error: "unauthorized" }, 401);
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
