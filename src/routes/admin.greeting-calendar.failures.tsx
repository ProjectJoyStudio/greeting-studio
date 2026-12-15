import { createFileRoute } from "@tanstack/react-router";
import { CalendarFailuresPage } from "@/components/admin/greeting-calendar/lists";
import { calAdminHead, mergeCalSearch, readCalSearch, type CalPatch } from "@/lib/greeting-calendar/admin-model";

// Greeting Calendar administration. Opening the page proves nothing: every
// read is authorized on the server.
export const Route = createFileRoute("/admin/greeting-calendar/failures")({
  validateSearch: readCalSearch,
  head: () => calAdminHead("Calendar technical failures"),
  component: Page,
});

function Page() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: CalPatch) => void navigate({ to: ".", search: (prev) => mergeCalSearch(prev, patch), replace: true });
  return <CalendarFailuresPage search={search} setSearch={setSearch} />;
}
