import { createFileRoute } from "@tanstack/react-router";
import { MarkingStatisticsPage } from "@/components/admin/content-marking/overview";
import { markAdminHead, mergeMarkSearch, readMarkSearch, type MarkPatch } from "@/lib/content-marking/admin-model";

// AI Content Marking Management. Opening the page proves nothing: every read
// and every change is authorized on the server. Filters and pages live in the URL.
export const Route = createFileRoute("/admin/content-marking/statistics")({
  validateSearch: readMarkSearch,
  head: () => markAdminHead("AI marking statistics"),
  component: Page,
});

function Page() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: MarkPatch) => void navigate({ to: ".", search: (prev) => mergeMarkSearch(prev, patch), replace: true });
  return <MarkingStatisticsPage search={search} setSearch={setSearch} />;
}
