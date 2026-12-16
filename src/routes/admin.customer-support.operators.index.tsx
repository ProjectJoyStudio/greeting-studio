import { createFileRoute } from "@tanstack/react-router";
import { SupportOperatorsPage } from "@/components/admin/customer-support/operators";
import { supAdminHead } from "@/lib/support/admin-model";

// Operators and Permissions. Super Admin only, decided on the server for every read and change.
export const Route = createFileRoute("/admin/customer-support/operators/")({
  head: () => supAdminHead("Operators and Permissions"),
  component: SupportOperatorsPage,
});
