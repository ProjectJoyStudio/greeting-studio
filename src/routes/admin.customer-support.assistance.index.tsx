import { createFileRoute } from "@tanstack/react-router";
import { AssistAdminPage } from "@/components/admin/customer-support/assist";
import { mergeSupSearch, readSupSearch, supAdminHead, type SupPatch } from "@/lib/support/admin-model";

// Joint Customer Assistance. Admin and Super Admin only, decided on the server for every read and change.
export const Route = createFileRoute("/admin/customer-support/assistance/")({
  validateSearch: readSupSearch,
  head: () => supAdminHead("Joint Customer Assistance"),
  component: Page,
});

function Page() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: SupPatch) => void navigate({ to: ".", search: (prev) => mergeSupSearch(prev, patch), replace: true });
  return <AssistAdminPage search={search} setSearch={setSearch} />;
}
