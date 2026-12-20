import { createFileRoute } from "@tanstack/react-router";
import { IncomePage } from "@/components/admin/accounting/income";
import { incomeSearch, mergeIncomeSearch, type IncomePatch, type IncomeSearch } from "@/lib/accounting/income";
import { accountingHead } from "@/lib/accounting/model";

// Accounting: Income. Opening the page proves nothing: every read and every change is authorized on
// the server (the Super Admin always; anyone else only with an individual grant).
export const Route = createFileRoute("/admin/accounting/income")({
  validateSearch: (search: Record<string, unknown>): IncomeSearch => incomeSearch(search),
  head: () => accountingHead("Accounting income"),
  component: Page,
});

function Page() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: IncomePatch) => void navigate({ to: ".", search: (prev) => mergeIncomeSearch(prev, patch), replace: true });
  return <IncomePage search={search} setSearch={setSearch} />;
}
