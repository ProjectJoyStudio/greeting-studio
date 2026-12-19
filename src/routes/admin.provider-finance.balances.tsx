import { createFileRoute } from "@tanstack/react-router";
import { FinanceBalancesPage } from "@/components/admin/provider-finance/ledger";
import { financeHead } from "@/lib/provider-finance/model";

// Provider Finance Management. Opening the page proves nothing: every read
// and every change is authorized on the server.
export const Route = createFileRoute("/admin/provider-finance/balances")({
  head: () => financeHead("Provider balances"),
  component: FinanceBalancesPage,
});
