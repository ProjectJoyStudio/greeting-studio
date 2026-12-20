import { createFileRoute } from "@tanstack/react-router";
import { DocumentsPage } from "@/components/admin/accounting/documents";
import { documentsSearch, mergeDocumentsSearch, type DocumentsPatch, type DocumentsSearch } from "@/lib/accounting/documents";
import { accountingHead } from "@/lib/accounting/model";

// Accounting: Financial Documents. Opening the page proves nothing: every read, upload, download and
// change is authorized on the server (the Super Admin always; anyone else only with an individual grant).
export const Route = createFileRoute("/admin/accounting/documents")({
  validateSearch: (search: Record<string, unknown>): DocumentsSearch => documentsSearch(search),
  head: () => accountingHead("Financial documents"),
  component: Page,
});

function Page() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: DocumentsPatch) => void navigate({ to: ".", search: (prev) => mergeDocumentsSearch(prev, patch), replace: true });
  return <DocumentsPage search={search} setSearch={setSearch} />;
}
