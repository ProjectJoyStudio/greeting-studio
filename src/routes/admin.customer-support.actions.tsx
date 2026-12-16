import { createFileRoute } from "@tanstack/react-router";
import { SupportActionsPage } from "@/components/admin/customer-support/stats";
import { supAdminHead } from "@/lib/support/admin-model";
import { mergeStatSearch, readStatSearch, type StatPatch } from "@/lib/support/stats-model";

// Action History. Admin and Super Admin only, decided on the server.
export const Route = createFileRoute("/admin/customer-support/actions")({
  validateSearch: readStatSearch,
  head: () => supAdminHead("Support action history"),
  component: Page,
});

function Page() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: StatPatch) => void navigate({ to: ".", search: (prev) => mergeStatSearch(prev, patch), replace: true });
  return <SupportActionsPage search={search} setSearch={setSearch} />;
}
