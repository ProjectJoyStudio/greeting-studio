import { createFileRoute } from "@tanstack/react-router";

// Records waiting payment events in Accounting (Order 35.1). Only the platform's scheduler may call it,
// and no schedule exists: creating one needs the owner's authorization. While automatic recording is
// locked off the database refuses and nothing is recorded. The answer holds counts only.
export const Route = createFileRoute("/api/public/accounting-capture")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { authenticateCronRequest } = await import("@/integrations/supabase/cron-auth");
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;
        const { processAccountingCapture } = await import("@/lib/accounting/income.server");
        try {
          return Response.json(await processAccountingCapture(), { headers: { "cache-control": "no-store" } });
        } catch {
          return Response.json({ error: "processing_failed" }, { status: 503 });
        }
      },
    },
  },
});
