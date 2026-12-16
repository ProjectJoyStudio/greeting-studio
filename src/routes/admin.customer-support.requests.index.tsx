import { createFileRoute } from "@tanstack/react-router";
import { SupportRequestsPage } from "@/components/admin/customer-support/pages";
import { mergeSupSearch, readSupSearch, supAdminHead, type SupPatch } from "@/lib/support/admin-model";

// Customer Support administration. Opening the page proves nothing: every read is authorized on the server.
export const Route = createFileRoute("/admin/customer-support/requests/")({
  validateSearch: readSupSearch,
  head: () => supAdminHead("Customer requests"),
  component: Page,
});

function Page() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: SupPatch) => void navigate({ to: ".", search: (prev) => mergeSupSearch(prev, patch), replace: true });
  return <SupportRequestsPage search={search} setSearch={setSearch} />;
}
