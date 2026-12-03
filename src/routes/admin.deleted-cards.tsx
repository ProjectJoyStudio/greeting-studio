import { createFileRoute } from "@tanstack/react-router";
import { DeletedCardsPage } from "@/components/admin/deleted-cards/DeletedCardsPage";

export const Route = createFileRoute("/admin/deleted-cards")({
  head: () => ({
    meta: [
      { title: "Create Card orders — Project Joy Admin" },
      { name: "description", content: "Manage Create Card orders, generated variants, drafts, recovery, retention and verified deletion." },
      { property: "og:title", content: "Create Card orders — Project Joy Admin" },
      { property: "og:description", content: "Unified administration of Create Card orders and every stored image variant." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: DeletedCardsPage,
});