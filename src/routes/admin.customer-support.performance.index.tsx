import { createFileRoute } from "@tanstack/react-router";
import { SupportPerformancePage } from "@/components/admin/customer-support/stats";
import { supAdminHead } from "@/lib/support/admin-model";
import { mergeStatSearch, readStatSearch, type StatPatch } from "@/lib/support/stats-model";

// Operator Performance: every operator in the chosen period.
export const Route = createFileRoute("/admin/customer-support/performance/")({
  validateSearch: readStatSearch,
  head: () => supAdminHead("Operator performance"),
  component: Page,
});

function Page() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: StatPatch) => void navigate({ to: ".", search: (prev) => mergeStatSearch(prev, patch), replace: true });
  return <SupportPerformancePage search={search} setSearch={setSearch} />;
}
