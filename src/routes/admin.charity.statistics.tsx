import { createFileRoute } from "@tanstack/react-router";
import { CharityStatisticsPage } from "@/components/admin/charity/home";
import { charityAdminHead, mergeCharitySearch, readCharitySearch, type CharityPatch } from "@/lib/charity/admin-model";

// JOY Charity Donation Box administration. Opening the page proves nothing: every read
// is authorized on the server (Admin and Super Admin only).
export const Route = createFileRoute("/admin/charity/statistics")({
  validateSearch: readCharitySearch,
  head: () => charityAdminHead("Charity statistics"),
  component: Page,
});

function Page() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: CharityPatch) => void navigate({ to: ".", search: (prev) => mergeCharitySearch(prev, patch), replace: true });
  return <CharityStatisticsPage search={search} setSearch={setSearch} />;
}
