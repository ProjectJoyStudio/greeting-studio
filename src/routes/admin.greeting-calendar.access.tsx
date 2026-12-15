import { createFileRoute } from "@tanstack/react-router";
import { CalendarAccessPage } from "@/components/admin/greeting-calendar/access";
import { calAdminHead, mergeCalSearch, readCalSearch, type CalPatch } from "@/lib/greeting-calendar/admin-model";

// Calendar access, renewals and the access price. Opening the page proves
// nothing: every read and the price change are authorized on the server.
export const Route = createFileRoute("/admin/greeting-calendar/access")({
  validateSearch: readCalSearch,
  head: () => calAdminHead("Greeting Calendar access and renewal"),
  component: Page,
});

function Page() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: CalPatch) => void navigate({ to: ".", search: (prev) => mergeCalSearch(prev, patch), replace: true });
  return <CalendarAccessPage search={search} setSearch={setSearch} />;
}
