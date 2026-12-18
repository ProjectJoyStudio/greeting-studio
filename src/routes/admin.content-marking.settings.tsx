import { createFileRoute } from "@tanstack/react-router";
import { MarkingSettingsPage } from "@/components/admin/content-marking/settings";
import { markAdminHead } from "@/lib/content-marking/admin-model";

// AI Content Marking Management. Opening the page proves nothing: every read
// and every change is authorized on the server.
export const Route = createFileRoute("/admin/content-marking/settings")({
  head: () => markAdminHead("AI marking settings"),
  component: MarkingSettingsPage,
});
