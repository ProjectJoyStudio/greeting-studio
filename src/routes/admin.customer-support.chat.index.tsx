import { createFileRoute } from "@tanstack/react-router";
import { SupportChatHomePage } from "@/components/admin/customer-support/chat";
import { supAdminHead } from "@/lib/support/admin-model";

// Internal Staff Chat: team chat, private conversations and colleague search. Opening the page proves nothing: every read is authorized on the server.
export const Route = createFileRoute("/admin/customer-support/chat/")({
  head: () => supAdminHead("Internal staff chat"),
  component: SupportChatHomePage,
});
