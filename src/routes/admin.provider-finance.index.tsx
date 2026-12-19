import { createFileRoute } from "@tanstack/react-router";
import { ProviderFinanceHome } from "@/components/admin/provider-finance/pages";
import { financeHead } from "@/lib/provider-finance/model";

// Provider Finance Management. Opening the page proves nothing: every read
// and every change is authorized on the server.
export const Route = createFileRoute("/admin/provider-finance/")({
  head: () => financeHead("Provider Finance Management"),
  component: ProviderFinanceHome,
});
