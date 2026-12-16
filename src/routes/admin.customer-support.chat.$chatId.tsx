import { createFileRoute } from "@tanstack/react-router";
import { SupportChatPage } from "@/components/admin/customer-support/chat";
import { supAdminHead } from "@/lib/support/admin-model";

// One internal conversation. Opening the page proves nothing: only its participants get anything from the server.
export const Route = createFileRoute("/admin/customer-support/chat/$chatId")({
  head: () => supAdminHead("Internal staff chat"),
  component: Page,
});

function Page() {
  const { chatId } = Route.useParams();
  return <SupportChatPage key={chatId} chatId={chatId} />;
}
