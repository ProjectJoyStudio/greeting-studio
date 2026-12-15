import { createFileRoute } from "@tanstack/react-router";
import { CalendarSettingsAdminPage } from "@/components/admin/greeting-calendar/settings";
import { calAdminHead } from "@/lib/greeting-calendar/admin-model";

// Editable calendar settings. Opening the page proves nothing: reading and
// saving are both authorized on the server (Admin and Super Admin only).
export const Route = createFileRoute("/admin/greeting-calendar/settings")({
  head: () => calAdminHead("Greeting Calendar settings"),
  component: CalendarSettingsAdminPage,
});
