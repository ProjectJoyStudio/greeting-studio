import { createFileRoute } from "@tanstack/react-router";

// Refreshes Accounting's monthly consolidation of provider consumption (Order 35.2) for the current and
// the previous month, from records the site already holds. Only the platform's scheduler may call it,
// and no schedule exists: creating one needs the owner's authorization. No provider is contacted.
export const Route = createFileRoute("/api/public/accounting-provider-consolidate")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { authenticateCronRequest } = await import("@/integrations/supabase/cron-auth");
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;
        const { consolidateRecentMonths } = await import("@/lib/accounting/expenses.server");
        try {
          return Response.json(await consolidateRecentMonths(), { headers: { "cache-control": "no-store" } });
        } catch {
          return Response.json({ error: "processing_failed" }, { status: 503 });
        }
      },
    },
  },
});
