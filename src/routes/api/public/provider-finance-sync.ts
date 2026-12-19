import { createFileRoute } from "@tanstack/react-router";

/**
 * Callback for the centralized synchronization of provider finance data (order 33.1). No schedule
 * calls it: external synchronization is locked off in the database, and while it is off every
 * request is refused before anything else happens. Once the owner authorizes synchronization,
 * only the platform's managed schedule may call it. It returns counts only, never financial data.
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
          return Response.json(await syncDueAccounts(), { headers });
        } catch {
          return Response.json({ error: "sync_failed" }, { status: 503, headers });
        }
      },
    },
  },
});
