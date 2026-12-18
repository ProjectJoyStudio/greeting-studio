import { createFileRoute } from "@tanstack/react-router";

/**
 * Callback for background AI content marking jobs (order 30.1). No schedule calls it: scheduling
 * is locked off, and while it is off every request is refused before anything else happens.
 * Once the owner authorizes activation, only the platform's managed schedule may call it.
 */
export const Route = createFileRoute("/api/public/content-marking-jobs")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const headers = { "cache-control": "no-store" };
        try {
          const { readMarkingSettings } = await import("@/lib/content-marking/records.server");
          const settings = await readMarkingSettings();
          if (!settings.processingEnabled || !settings.schedulingEnabled) return Response.json({ error: "switched_off" }, { status: 409, headers });
          const { authenticateCronRequest } = await import("@/integrations/supabase/cron-auth");
          const denied = await authenticateCronRequest(request);
          if (denied) return denied;
          const { runMarkingJobs } = await import("@/lib/content-marking/job-runner.server");
          return Response.json(await runMarkingJobs(), { headers });
        } catch {
          return Response.json({ error: "processing_failed" }, { status: 503, headers });
        }
      },
    },
  },
});
