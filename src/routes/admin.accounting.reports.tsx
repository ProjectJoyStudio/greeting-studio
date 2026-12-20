import { createFileRoute } from "@tanstack/react-router";
import { ReportsPage } from "@/components/admin/accounting/reports";
import { accountingHead } from "@/lib/accounting/model";
import { mergeReportsSearch, reportsSearch, type ReportsPatch, type ReportsSearch } from "@/lib/accounting/overview";

// Accounting: financial reports. Opening the page proves nothing: every read and every export is authorized on
// the server (the Super Admin always; anyone else only with an individual grant).
export const Route = createFileRoute("/admin/accounting/reports")({
  validateSearch: (search: Record<string, unknown>): ReportsSearch => reportsSearch(search),
  head: () => accountingHead("Financial reports"),
  component: Page,
});

function Page() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: ReportsPatch) => void navigate({ to: ".", search: (prev) => mergeReportsSearch(prev, patch), replace: true });
  return <ReportsPage search={search} setSearch={setSearch} />;
}
