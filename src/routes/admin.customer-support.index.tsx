import { createFileRoute } from "@tanstack/react-router";
import { SupportAdminHome } from "@/components/admin/customer-support/pages";
import { supAdminHead } from "@/lib/support/admin-model";

// Landing page of the Customer Support administration: counters and three navigation cards.
export const Route = createFileRoute("/admin/customer-support/")({
  head: () => supAdminHead("Customer Support"),
  component: SupportAdminHome,
});
