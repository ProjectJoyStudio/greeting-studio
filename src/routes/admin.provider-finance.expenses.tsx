import { createFileRoute } from "@tanstack/react-router";
import { FinanceExpensesPage } from "@/components/admin/provider-finance/pages";
import { financeHead } from "@/lib/provider-finance/model";

// Provider Finance Management. Opening the page proves nothing: every read
// and every change is authorized on the server.
export const Route = createFileRoute("/admin/provider-finance/expenses")({
  head: () => financeHead("Provider expenses"),
  component: FinanceExpensesPage,
});
