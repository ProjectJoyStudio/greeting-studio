import { createFileRoute } from "@tanstack/react-router";
import { ExpensesPage } from "@/components/admin/accounting/expenses";
import { expensesSearch, mergeExpensesSearch, type ExpensesPatch, type ExpensesSearch } from "@/lib/accounting/expenses";
import { accountingHead } from "@/lib/accounting/model";

// Accounting: Expenses. Opening the page proves nothing: every read and every change is authorized on
// the server (the Super Admin always; anyone else only with an individual grant).
export const Route = createFileRoute("/admin/accounting/expenses")({
  validateSearch: (search: Record<string, unknown>): ExpensesSearch => expensesSearch(search),
  head: () => accountingHead("Accounting expenses"),
  component: Page,
});

function Page() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: ExpensesPatch) => void navigate({ to: ".", search: (prev) => mergeExpensesSearch(prev, patch), replace: true });
  return <ExpensesPage search={search} setSearch={setSearch} />;
}
