import { createFileRoute } from "@tanstack/react-router";
import { CalendarMonitoringPage } from "@/components/admin/greeting-calendar/overview";
import { calAdminHead } from "@/lib/greeting-calendar/admin-model";

// Live state of the reminder system. Authorized on the server.
export const Route = createFileRoute("/admin/greeting-calendar/monitoring")({
  head: () => calAdminHead("Greeting Calendar monitoring"),
  component: CalendarMonitoringPage,
});
