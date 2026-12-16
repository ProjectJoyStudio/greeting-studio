import { createFileRoute } from "@tanstack/react-router";
import { SupportOperatorPage } from "@/components/admin/customer-support/operators";
import { supAdminHead } from "@/lib/support/admin-model";

// One operator: names, job title, individual permissions, products, limit and the management history. Super Admin only.
export const Route = createFileRoute("/admin/customer-support/operators/$userId")({
  head: () => supAdminHead("Support operator"),
  component: Page,
});

function Page() {
  const { userId } = Route.useParams();
  return <SupportOperatorPage key={userId} userId={userId} />;
}
