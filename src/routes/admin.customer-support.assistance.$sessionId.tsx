import { createFileRoute } from "@tanstack/react-router";
import { AssistSessionPage } from "@/components/admin/customer-support/assist";
import { supAdminHead } from "@/lib/support/admin-model";

// One joint assistance session with its history. Admin and Super Admin only, decided on the server.
export const Route = createFileRoute("/admin/customer-support/assistance/$sessionId")({
  head: () => supAdminHead("Joint assistance session"),
  component: Page,
});

function Page() {
  const { sessionId } = Route.useParams();
  return <AssistSessionPage key={sessionId} sessionId={sessionId} />;
}
