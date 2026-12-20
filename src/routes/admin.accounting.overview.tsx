import { createFileRoute } from "@tanstack/react-router";
import { OverviewPage } from "@/components/admin/accounting/overview";
import { accountingHead } from "@/lib/accounting/model";
import { mergeOverviewSearch, overviewSearch, type OverviewPatch, type OverviewSearch } from "@/lib/accounting/overview";

// Accounting: Financial Overview. Opening the page proves nothing: every read and every export is authorized on
// the server (the Super Admin always; anyone else only with an individual grant).
export const Route = createFileRoute("/admin/accounting/overview")({
  validateSearch: (search: Record<string, unknown>): OverviewSearch => overviewSearch(search),
  head: () => accountingHead("Financial overview"),
  component: Page,
});

function Page() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: OverviewPatch) => void navigate({ to: ".", search: (prev) => mergeOverviewSearch(prev, patch), replace: true });
  return <OverviewPage search={search} setSearch={setSearch} />;
}
