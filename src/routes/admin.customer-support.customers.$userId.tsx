import { createFileRoute } from "@tanstack/react-router";
import { SupportCustomerPage } from "@/components/admin/customer-support/pages";
import { mergeSupSearch, readSupSearch, supAdminHead, type SupPatch } from "@/lib/support/admin-model";

// One customer's support information only. Every read is authorized on the server.
export const Route = createFileRoute("/admin/customer-support/customers/$userId")({
  validateSearch: readSupSearch,
  head: () => supAdminHead("Customer support page"),
  component: Page,
});

function Page() {
  const { userId } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: SupPatch) => void navigate({ to: ".", search: (prev) => mergeSupSearch(prev, patch), replace: true });
  return <SupportCustomerPage key={userId} userId={userId} search={search} setSearch={setSearch} />;
}
