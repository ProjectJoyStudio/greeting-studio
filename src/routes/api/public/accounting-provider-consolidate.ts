import { createFileRoute } from "@tanstack/react-router";

// Refreshes Accounting's monthly consolidation of provider consumption (Order 35.2) for the current and
// the previous month, and (Order 35.7) the credit statistics of the same two months, from records the site
// already holds. Only the platform's scheduler may call it, and a schedule is created only with the
// owner's authorization. No provider is contacted and no wallet is changed. Each part reports for itself:
// one failing never hides the other, and "ok" is true only when both really ran.
export const Route = createFileRoute("/api/public/accounting-provider-consolidate")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { authenticateCronRequest } = await import("@/integrations/supabase/cron-auth");
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;
        const [{ consolidateRecentMonths }, { consolidateRecentCredits }] = await Promise.all([
          import("@/lib/accounting/expenses.server"), import("@/lib/accounting/overview.server"),
        ]);
        const [provider, credits] = await Promise.all([
          consolidateRecentMonths().catch(() => ({ ok: false as const, code: "failed" })),
          consolidateRecentCredits().catch(() => ({ ok: false as const, code: "failed" })),
        ]);
        const ok = provider.ok && credits.ok;
        return Response.json({ ok, provider, credits }, { status: ok ? 200 : 503, headers: { "cache-control": "no-store" } });
      },
    },
  },
});
