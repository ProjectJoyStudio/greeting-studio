import { createFileRoute } from "@tanstack/react-router";
import { SupportTranslationPage } from "@/components/admin/customer-support/translation";
import { supAdminHead } from "@/lib/support/admin-model";

// Translation Settings. Admin and Super Admin only, decided on the server for every read and change.
export const Route = createFileRoute("/admin/customer-support/translation")({
  head: () => supAdminHead("Translation Settings"),
  component: SupportTranslationPage,
});
