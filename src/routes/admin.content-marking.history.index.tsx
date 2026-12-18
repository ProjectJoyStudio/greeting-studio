import { createFileRoute } from "@tanstack/react-router";
import { MarkingHistoryPage } from "@/components/admin/content-marking/history";
import { markAdminHead, mergeMarkSearch, readMarkSearch, type MarkPatch } from "@/lib/content-marking/admin-model";

// AI Content Marking Management. Opening the page proves nothing: every read
// and every change is authorized on the server. Filters and pages live in the URL.
export const Route = createFileRoute("/admin/content-marking/history/")({
  validateSearch: readMarkSearch,
  head: () => markAdminHead("AI marking history"),
  component: Page,
});

function Page() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: MarkPatch) => void navigate({ to: ".", search: (prev) => mergeMarkSearch(prev, patch), replace: true });
  return <MarkingHistoryPage search={search} setSearch={setSearch} />;
}
