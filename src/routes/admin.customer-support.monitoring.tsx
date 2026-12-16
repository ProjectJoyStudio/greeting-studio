import { createFileRoute } from "@tanstack/react-router";
import { SupportMonitorPage } from "@/components/admin/customer-support/stats";
import { supAdminHead } from "@/lib/support/admin-model";

// Real-Time Monitoring: refreshed every 30 seconds while the page is open and visible.
export const Route = createFileRoute("/admin/customer-support/monitoring")({
  head: () => supAdminHead("Support monitoring"),
  component: Page,
});

function Page() {
  return <SupportMonitorPage />;
}
