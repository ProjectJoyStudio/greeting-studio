import { createFileRoute } from "@tanstack/react-router";
import { CalendarAdminHome } from "@/components/admin/greeting-calendar/overview";
import { calAdminHead } from "@/lib/greeting-calendar/admin-model";

// Landing page of the Greeting Calendar administration: six navigation cards.
export const Route = createFileRoute("/admin/greeting-calendar/")({
  head: () => calAdminHead("Greeting Calendar Management"),
  component: CalendarAdminHome,
});
