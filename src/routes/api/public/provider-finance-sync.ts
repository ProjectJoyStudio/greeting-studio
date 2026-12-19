import { createFileRoute } from "@tanstack/react-router";

/**
 * Callback of the centralized schedule for provider finance data (orders 33.1 and 33.2). Only the
 * platform's managed schedule may call it. Each call refreshes the accounts that are due (the
 * database refuses everything else: switched-off accounts, duplicates, retries not yet due) and
 * then brings the financial warnings up to date. It returns counts only, never financial data.
 */
export const Route = createFileRoute("/api/public/provider-finance-sync")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const headers = { "cache-control": "no-store" };
        try {
          const { syncEnabled, syncDueAccounts } = await import("@/lib/provider-finance/sync.server");
          if (!(await syncEnabled())) return Response.json({ error: "switched_off" }, { status: 409, headers });
          const { authenticateCronRequest } = await import("@/integrations/supabase/cron-auth");
          const denied = await authenticateCronRequest(request);
          if (denied) return denied;
          const done = await syncDueAccounts();
          // Also when nothing was due: information becomes outdated by time alone.
          const { evaluateWarnings } = await import("@/lib/provider-finance/warnings.server");
          await evaluateWarnings();
          return Response.json(done, { headers });
        } catch {
          return Response.json({ error: "sync_failed" }, { status: 503, headers });
        }
      },
    },
  },
});
