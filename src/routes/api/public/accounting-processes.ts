import { createFileRoute } from "@tanstack/react-router";

// The one scheduler address of Accounting (Order 35.7.1). Only the platform's scheduler may call it. Each
// call notes itself and runs the processes the Super Admin switched on whose interval has passed, one
// after another; with everything off it does nothing else. No provider or bank is contacted, no payment
// or credit is touched. The answer names processes and outcomes only, never a figure.
export const Route = createFileRoute("/api/public/accounting-processes")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { authenticateCronRequest } = await import("@/integrations/supabase/cron-auth");
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;
        const headers = { "cache-control": "no-store" };
        try {
          const { runDueProcesses } = await import("@/lib/accounting/processes.server");
          return Response.json({ ok: true, processes: await runDueProcesses() }, { headers });
        } catch {
          return Response.json({ error: "processing_failed" }, { status: 503, headers });
        }
      },
    },
  },
});
