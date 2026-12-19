import { createFileRoute } from "@tanstack/react-router";
import { CharityAdminHome } from "@/components/admin/charity/home";
import { charityAdminHead } from "@/lib/charity/admin-model";

// JOY Charity Donation Box administration. Opening the page proves nothing: every read
// and every change is authorized on the server (Admin and Super Admin only).
export const Route = createFileRoute("/admin/charity/")({
  head: () => charityAdminHead("JOY Charity Donation Box"),
  component: CharityAdminHome,
});
