import { createFileRoute } from "@tanstack/react-router";

// Runs the Financial Control checks of Accounting (Order 35.6) from records the site already holds. Only
// the platform's scheduler may call it, and no schedule exists: creating one needs the owner's
// authorization. While monitoring is switched off, or before the configured interval has passed, the
// call does nothing. No provider is contacted and nothing financial is changed. The answer carries no figure.
export const Route = createFileRoute("/api/public/accounting-control")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { authenticateCronRequest } = await import("@/integrations/supabase/cron-auth");
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;
        const { runControl } = await import("@/lib/accounting/control.server");
        const headers = { "cache-control": "no-store" };
        try {
          const result = await runControl(null);
          return Response.json(result.ok ? { ok: true } : { ok: false, code: result.code }, { headers });
        } catch {
          return Response.json({ error: "processing_failed" }, { status: 503, headers });
        }
      },
    },
  },
});
