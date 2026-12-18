import { createFileRoute } from "@tanstack/react-router";
import { MarkingRecordPage } from "@/components/admin/content-marking/history";
import { markAdminHead } from "@/lib/content-marking/admin-model";

// One marking record with its origin, markings, attempts, times and errors. Authorized on the server.
export const Route = createFileRoute("/admin/content-marking/history/$recordId")({
  head: () => markAdminHead("AI marking record"),
  component: Page,
});

function Page() {
  const { recordId } = Route.useParams();
  return <MarkingRecordPage recordId={recordId} />;
}
