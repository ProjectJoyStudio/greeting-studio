import { createFileRoute } from "@tanstack/react-router";
import { MarkingFailuresPage } from "@/components/admin/content-marking/queue";
import { markAdminHead, mergeMarkSearch, readMarkSearch, type MarkPatch } from "@/lib/content-marking/admin-model";

// AI Content Marking Management. Opening the page proves nothing: every read
// and every change is authorized on the server. Filters and pages live in the URL.
export const Route = createFileRoute("/admin/content-marking/failures")({
  validateSearch: readMarkSearch,
  head: () => markAdminHead("AI marking failures and queue"),
  component: Page,
});

function Page() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: MarkPatch) => void navigate({ to: ".", search: (prev) => mergeMarkSearch(prev, patch), replace: true });
  return <MarkingFailuresPage search={search} setSearch={setSearch} />;
}
