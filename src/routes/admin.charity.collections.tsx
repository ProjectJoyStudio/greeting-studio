import { createFileRoute } from "@tanstack/react-router";
import { CharityCollectionsPage } from "@/components/admin/charity/collections";
import { charityAdminHead } from "@/lib/charity/admin-model";

// JOY Charity Donation Box administration. Opening the page proves nothing: every read
// and every change is authorized on the server (Admin and Super Admin only).
export const Route = createFileRoute("/admin/charity/collections")({
  head: () => charityAdminHead("Collection management"),
  component: CharityCollectionsPage,
});
