import { createFileRoute } from "@tanstack/react-router";
import { FinanceSettingsPage } from "@/components/admin/provider-finance/manage";
import { financeHead } from "@/lib/provider-finance/model";

// Provider Finance Management. Opening the page proves nothing: every read
// and every change is authorized on the server.
export const Route = createFileRoute("/admin/provider-finance/settings")({
  head: () => financeHead("Financial settings"),
  component: FinanceSettingsPage,
});
