import { createFileRoute } from "@tanstack/react-router";
import { CalendarStatisticsPage } from "@/components/admin/greeting-calendar/overview";
import { calAdminHead, mergeCalSearch, readCalSearch, type CalPatch } from "@/lib/greeting-calendar/admin-model";

// Greeting Calendar administration. Opening the page proves nothing: every
// read is authorized on the server.
export const Route = createFileRoute("/admin/greeting-calendar/statistics")({
  validateSearch: readCalSearch,
  head: () => calAdminHead("Greeting Calendar statistics"),
  component: Page,
});

function Page() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: CalPatch) => void navigate({ to: ".", search: (prev) => mergeCalSearch(prev, patch), replace: true });
  return <CalendarStatisticsPage search={search} setSearch={setSearch} />;
}
