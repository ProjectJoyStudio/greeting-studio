import { createFileRoute } from "@tanstack/react-router";
import { AccountingSettingsPage } from "@/components/admin/accounting/settings";
import { accountingHead, isSettingsTab, type SettingsTab } from "@/lib/accounting/model";

// Accounting: Settings and Access. Opening the page proves nothing: every read and every change is
// authorized on the server.
export const Route = createFileRoute("/admin/accounting/settings")({
  validateSearch: (search: Record<string, unknown>): { tab?: SettingsTab } => {
    const tab = search["tab"];
    return isSettingsTab(tab) ? { tab } : {};
  },
  head: () => accountingHead("Accounting settings and access"),
  component: Page,
});

function Page() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setTab = (tab: SettingsTab) => void navigate({ to: ".", search: tab === "general" ? {} : { tab }, replace: true });
  return <AccountingSettingsPage tab={search.tab ?? "general"} setTab={setTab} />;
}
