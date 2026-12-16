import { createFileRoute } from "@tanstack/react-router";
import { SupportSatisfactionPage } from "@/components/admin/customer-support/stats";
import { supAdminHead } from "@/lib/support/admin-model";
import { mergeStatSearch, readStatSearch, type StatPatch } from "@/lib/support/stats-model";

// Customer Satisfaction: ratings customers chose to give for completed requests.
export const Route = createFileRoute("/admin/customer-support/satisfaction")({
  validateSearch: readStatSearch,
  head: () => supAdminHead("Customer satisfaction"),
  component: Page,
});

function Page() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: StatPatch) => void navigate({ to: ".", search: (prev) => mergeStatSearch(prev, patch), replace: true });
  return <SupportSatisfactionPage search={search} setSearch={setSearch} />;
}
