import { createFileRoute } from "@tanstack/react-router";
import { CharityReportsAdminPage } from "@/components/admin/charity/reports";
import { charityAdminHead, mergeCharitySearch, readCharitySearch, type CharityPatch } from "@/lib/charity/admin-model";

// JOY Charity Donation Box administration. Opening the page proves nothing: every read
// and every change is authorized on the server (Admin and Super Admin only).
export const Route = createFileRoute("/admin/charity/reports")({
  validateSearch: readCharitySearch,
  head: () => charityAdminHead("Public charity reports"),
  component: Page,
});

function Page() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: CharityPatch) => void navigate({ to: ".", search: (prev) => mergeCharitySearch(prev, patch), replace: true });
  return <CharityReportsAdminPage search={search} setSearch={setSearch} />;
}
