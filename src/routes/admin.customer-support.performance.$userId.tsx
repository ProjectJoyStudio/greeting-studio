import { createFileRoute } from "@tanstack/react-router";
import { SupportOperatorPerfPage } from "@/components/admin/customer-support/stats";
import { supAdminHead } from "@/lib/support/admin-model";
import { mergeStatSearch, readStatSearch, type StatPatch } from "@/lib/support/stats-model";

// One operator's work and customer feedback in the chosen period.
export const Route = createFileRoute("/admin/customer-support/performance/$userId")({
  validateSearch: readStatSearch,
  head: () => supAdminHead("Operator performance"),
  component: Page,
});

function Page() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: StatPatch) => void navigate({ to: ".", search: (prev) => mergeStatSearch(prev, patch), replace: true });
  const { userId } = Route.useParams();
  return <SupportOperatorPerfPage key={userId} userId={userId} search={search} setSearch={setSearch} />;
}
