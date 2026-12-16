import { createFileRoute } from "@tanstack/react-router";
import { SupportKbArticlePage } from "@/components/admin/customer-support/kb";
import { supAdminHead } from "@/lib/support/admin-model";

// One knowledge article ("new" = a new one): text, product, topic, approval, on/off switch and the modification history.
export const Route = createFileRoute("/admin/customer-support/knowledge/$articleId")({
  head: () => supAdminHead("Knowledge article"),
  component: Page,
});

function Page() {
  const { articleId } = Route.useParams();
  return <SupportKbArticlePage key={articleId} articleId={articleId} />;
}
