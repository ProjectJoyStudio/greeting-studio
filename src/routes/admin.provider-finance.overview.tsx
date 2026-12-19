import { createFileRoute } from "@tanstack/react-router";
import { FinanceOverviewPage } from "@/components/admin/provider-finance/pages";
import { financeHead } from "@/lib/provider-finance/model";

// Provider Finance Management. Opening the page proves nothing: every read
// and every change is authorized on the server.
export const Route = createFileRoute("/admin/provider-finance/overview")({
  head: () => financeHead("Financial overview"),
  component: FinanceOverviewPage,
});
