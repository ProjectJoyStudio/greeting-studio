import { createFileRoute } from "@tanstack/react-router";
import { CharityAccountingPage } from "@/components/admin/accounting/charity";
import { charitySearch, mergeCharitySearch, type CharityPatch, type CharitySearch } from "@/lib/accounting/charity";
import { accountingHead } from "@/lib/accounting/model";

// Accounting: Charity Accounting. Opening the page proves nothing: every read and every change is
// authorized on the server (the Super Admin always; anyone else only with an individual grant).
export const Route = createFileRoute("/admin/accounting/charity")({
  validateSearch: (search: Record<string, unknown>): CharitySearch => charitySearch(search),
  head: () => accountingHead("Charity accounting"),
  component: Page,
});

function Page() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: CharityPatch) => void navigate({ to: ".", search: (prev) => mergeCharitySearch(prev, patch), replace: true });
  return <CharityAccountingPage search={search} setSearch={setSearch} />;
}
