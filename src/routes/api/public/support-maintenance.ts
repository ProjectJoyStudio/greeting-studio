import { createFileRoute } from "@tanstack/react-router";

// The single scheduler callback of customer support: continues AI answers whose page was
// closed and runs one bounded cleanup batch. Only the managed scheduler's credential is
// accepted. With the AI assistant and cleanup switched off it does nothing; the response
// carries counts only.
export const Route = createFileRoute("/api/public/support-maintenance")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { authenticateCronRequest } = await import("@/integrations/supabase/cron-auth");
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;
        const { runSupportMaintenance } = await import("@/lib/support/retention.server");
        try {
          return Response.json(await runSupportMaintenance(), { headers: { "cache-control": "no-store" } });
        } catch {
          return Response.json({ error: "processing_failed" }, { status: 503, headers: { "cache-control": "no-store" } });
        }
      },
    },
  },
});
