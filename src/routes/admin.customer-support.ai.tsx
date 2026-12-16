import { createFileRoute } from "@tanstack/react-router";
import { SupportAiPage } from "@/components/admin/customer-support/ai";
import { supAdminHead } from "@/lib/support/admin-model";

// AI Assistant Management. Admin and Super Admin only, decided on the server for every read and change.
export const Route = createFileRoute("/admin/customer-support/ai")({
  head: () => supAdminHead("AI Assistant Management"),
  component: SupportAiPage,
});
