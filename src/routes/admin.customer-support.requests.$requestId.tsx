import { createFileRoute } from "@tanstack/react-router";
import { SupportRequestPage } from "@/components/admin/customer-support/request";
import { supAdminHead } from "@/lib/support/admin-model";

// One support request. Opening the page proves nothing: every read and write is authorized on the server.
export const Route = createFileRoute("/admin/customer-support/requests/$requestId")({
  head: () => supAdminHead("Support request"),
  component: Page,
});

function Page() {
  const { requestId } = Route.useParams();
  return <SupportRequestPage key={requestId} requestId={requestId} />;
}
