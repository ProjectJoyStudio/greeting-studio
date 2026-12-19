import { createFileRoute } from "@tanstack/react-router";
import { FinanceProvidersPage } from "@/components/admin/provider-finance/manage";
import { financeHead } from "@/lib/provider-finance/model";

// Provider Finance Management. Opening the page proves nothing: every read
// and every change is authorized on the server.
export const Route = createFileRoute("/admin/provider-finance/providers")({
  head: () => financeHead("Provider management"),
  component: FinanceProvidersPage,
});
