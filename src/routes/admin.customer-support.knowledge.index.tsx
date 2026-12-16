import { createFileRoute } from "@tanstack/react-router";
import { SupportKbPage } from "@/components/admin/customer-support/kb";
import { supAdminHead } from "@/lib/support/admin-model";
import { mergeKbSearch, readKbSearch, type KbPatch } from "@/lib/support/ai-model";

// Support Knowledge Base. Staff with the knowledge-base permission only, decided on the server for every read and change.
export const Route = createFileRoute("/admin/customer-support/knowledge/")({
  validateSearch: readKbSearch,
  head: () => supAdminHead("Support Knowledge Base"),
  component: Page,
});

function Page() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: KbPatch) => void navigate({ to: ".", search: (prev) => mergeKbSearch(prev, patch), replace: true });
  return <SupportKbPage search={search} setSearch={setSearch} />;
}
