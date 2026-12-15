import { createFileRoute } from "@tanstack/react-router";
import { CalendarOccurrencePage } from "@/components/admin/greeting-calendar/lists";
import { calAdminHead } from "@/lib/greeting-calendar/admin-model";

// History of one event on one day. Authorized on the server.
export const Route = createFileRoute("/admin/greeting-calendar/occurrences/$occurrenceId")({
  head: () => calAdminHead("Calendar occurrence history"),
  component: Page,
});

function Page() {
  const { occurrenceId } = Route.useParams();
  return <CalendarOccurrencePage occurrenceId={occurrenceId} />;
}
