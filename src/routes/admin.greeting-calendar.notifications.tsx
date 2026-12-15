import { createFileRoute } from "@tanstack/react-router";
import { CalendarNotificationsPage } from "@/components/admin/greeting-calendar/lists";
import { calAdminHead, mergeCalSearch, readCalSearch, type CalPatch } from "@/lib/greeting-calendar/admin-model";

// Greeting Calendar administration. Opening the page proves nothing: every
// read is authorized on the server.
export const Route = createFileRoute("/admin/greeting-calendar/notifications")({
  validateSearch: readCalSearch,
  head: () => calAdminHead("Calendar notification history"),
  component: Page,
});

function Page() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: CalPatch) => void navigate({ to: ".", search: (prev) => mergeCalSearch(prev, patch), replace: true });
  return <CalendarNotificationsPage search={search} setSearch={setSearch} />;
}
