import { createFileRoute } from "@tanstack/react-router";
import { SupportStatsPage } from "@/components/admin/customer-support/stats";
import { supAdminHead } from "@/lib/support/admin-model";
import { mergeStatSearch, readStatSearch, type StatPatch } from "@/lib/support/stats-model";

// General Statistics. The right to see it is decided on the server for every read.
export const Route = createFileRoute("/admin/customer-support/statistics")({
  validateSearch: readStatSearch,
  head: () => supAdminHead("Support statistics"),
  component: Page,
});

function Page() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: StatPatch) => void navigate({ to: ".", search: (prev) => mergeStatSearch(prev, patch), replace: true });
  return <SupportStatsPage search={search} setSearch={setSearch} />;
}
