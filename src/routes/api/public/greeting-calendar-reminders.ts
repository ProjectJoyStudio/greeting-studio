import { createFileRoute } from "@tanstack/react-router";

// The single scheduler callback of the Greeting Calendar. Only the managed
// scheduler's credential is accepted; the response carries counts only.
export const Route = createFileRoute("/api/public/greeting-calendar-reminders")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { authenticateCronRequest } = await import("@/integrations/supabase/cron-auth");
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;
        const { runReminderCycle } = await import("@/lib/greeting-calendar/reminders.server");
        try {
          return Response.json(await runReminderCycle(crypto.randomUUID()), { headers: { "cache-control": "no-store" } });
        } catch {
          return Response.json({ error: "processing_failed" }, { status: 503, headers: { "cache-control": "no-store" } });
        }
      },
    },
  },
});
