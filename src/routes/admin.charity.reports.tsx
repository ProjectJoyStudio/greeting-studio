import { createFileRoute } from "@tanstack/react-router";
import { CharityReportsAdminPage } from "@/components/admin/charity/reports";
import { charityAdminHead } from "@/lib/charity/admin-model";

// JOY Charity Donation Box administration. Opening the page proves nothing: every read
// and every change is authorized on the server (Admin and Super Admin only).
export const Route = createFileRoute("/admin/charity/reports")({
  head: () => charityAdminHead("Public charity reports"),
  component: CharityReportsAdminPage,
});
