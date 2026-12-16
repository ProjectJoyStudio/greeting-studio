import { createFileRoute } from "@tanstack/react-router";
import { SupportSettingsPage } from "@/components/admin/customer-support/settings";
import { supAdminHead } from "@/lib/support/admin-model";

// Support Settings and Retention. Admin and Super Admin only, decided on the server for every read and change.
export const Route = createFileRoute("/admin/customer-support/settings")({
  head: () => supAdminHead("Support settings and retention"),
  component: Page,
});

function Page() {
  return <SupportSettingsPage />;
}
