import { createFileRoute } from "@tanstack/react-router";
import { FinanceExpensesPage } from "@/components/admin/provider-finance/ledger";
import { financeHead } from "@/lib/provider-finance/model";

// Provider Finance Management. Opening the page proves nothing: every read
// and every change is authorized on the server. The period and the grouping live in the address.
export const Route = createFileRoute("/admin/provider-finance/expenses")({
  validateSearch: (search: Record<string, unknown>): { period?: string; by?: string } => {
    const period = search["period"];
    const by = search["by"];
    return {
      ...(typeof period === "string" && period.length <= 20 ? { period } : {}),
      ...(typeof by === "string" && by.length <= 20 ? { by } : {}),
    };
  },
  head: () => financeHead("Expenses"),
  component: FinanceExpensesPage,
});
