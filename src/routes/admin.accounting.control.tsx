import { createFileRoute } from "@tanstack/react-router";
import { ControlPage } from "@/components/admin/accounting/control";
import { controlSearch, mergeControlSearch, type ControlPatch, type ControlSearch } from "@/lib/accounting/control";
import { accountingHead } from "@/lib/accounting/model";

// Accounting: Financial Control. Opening the page proves nothing: every read, every check and every change of
// the settings is authorized on the server (the Super Admin always; anyone else only with an individual grant).
export const Route = createFileRoute("/admin/accounting/control")({
  validateSearch: (search: Record<string, unknown>): ControlSearch => controlSearch(search),
  head: () => accountingHead("Financial control"),
  component: Page,
});

function Page() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: ControlPatch) => void navigate({ to: ".", search: (prev) => mergeControlSearch(prev, patch), replace: true });
  return <ControlPage search={search} setSearch={setSearch} />;
}
