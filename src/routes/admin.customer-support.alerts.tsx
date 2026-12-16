import { createFileRoute } from "@tanstack/react-router";
import { SupportAlertsPage } from "@/components/admin/customer-support/stats";
import { supAdminHead } from "@/lib/support/admin-model";

// Administrative Alerts: what needs attention right now.
export const Route = createFileRoute("/admin/customer-support/alerts")({
  head: () => supAdminHead("Support alerts"),
  component: Page,
});

function Page() {
  return <SupportAlertsPage />;
}
