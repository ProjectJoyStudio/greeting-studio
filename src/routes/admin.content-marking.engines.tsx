import { createFileRoute } from "@tanstack/react-router";
import { MarkingEnginesPage } from "@/components/admin/content-marking/settings";
import { markAdminHead } from "@/lib/content-marking/admin-model";

// AI Content Marking Management. Opening the page proves nothing: every read
// and every change is authorized on the server.
export const Route = createFileRoute("/admin/content-marking/engines")({
  head: () => markAdminHead("AI marking providers and engines"),
  component: MarkingEnginesPage,
});
