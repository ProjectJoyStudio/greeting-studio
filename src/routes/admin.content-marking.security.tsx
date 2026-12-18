import { createFileRoute } from "@tanstack/react-router";
import { MarkingSecurityPage } from "@/components/admin/content-marking/queue";
import { markAdminHead } from "@/lib/content-marking/admin-model";

// AI Content Marking Management. Opening the page proves nothing: every read
// and every change is authorized on the server.
export const Route = createFileRoute("/admin/content-marking/security")({
  head: () => markAdminHead("AI marking security and activation"),
  component: MarkingSecurityPage,
});
