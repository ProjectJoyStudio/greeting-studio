import { createFileRoute } from "@tanstack/react-router";
import { SupportDeskPage } from "@/components/admin/customer-support/desk";
import { mergeSupSearch, readSupSearch, supAdminHead, type SupPatch } from "@/lib/support/admin-model";
import { isSupQueue } from "@/lib/support/operators-model";

// One page of the operator workspace (new, mine, waiting, transferred, done). Opening it proves nothing: the list is authorized on the server.
export const Route = createFileRoute("/admin/customer-support/desk/$queue")({
  validateSearch: readSupSearch,
  head: () => supAdminHead("Support workspace"),
  component: Page,
});

function Page() {
  const { queue } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: SupPatch) => void navigate({ to: ".", search: (prev) => mergeSupSearch(prev, patch), replace: true });
  const shown = isSupQueue(queue) ? queue : "mine";
  return <SupportDeskPage key={shown} queue={shown} search={search} setSearch={setSearch} />;
}
