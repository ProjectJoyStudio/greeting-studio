import { createFileRoute } from "@tanstack/react-router";
import { MarkingMonitoringPage } from "@/components/admin/content-marking/overview";
import { markAdminHead } from "@/lib/content-marking/admin-model";

// AI Content Marking Management. Opening the page proves nothing: every read
// and every change is authorized on the server.
export const Route = createFileRoute("/admin/content-marking/monitoring")({
  head: () => markAdminHead("AI marking monitoring"),
  component: MarkingMonitoringPage,
});
