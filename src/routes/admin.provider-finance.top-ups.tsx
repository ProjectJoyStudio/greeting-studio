import { createFileRoute } from "@tanstack/react-router";
import { FinanceTopUpsPage } from "@/components/admin/provider-finance/ledger";
import { financeHead } from "@/lib/provider-finance/model";

// Provider Finance Management. Opening the page proves nothing: every read
// and every change is authorized on the server. The account filter lives in the address.
export const Route = createFileRoute("/admin/provider-finance/top-ups")({
  validateSearch: (search: Record<string, unknown>): { account?: string } => {
    const account = search["account"];
    return typeof account === "string" && /^[0-9a-f-]{36}$/i.test(account) ? { account } : {};
  },
  head: () => financeHead("Top-up history"),
  component: FinanceTopUpsPage,
});
