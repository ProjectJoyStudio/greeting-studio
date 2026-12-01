import { createFileRoute } from "@tanstack/react-router";
import { UserDraftsPage } from "@/components/admin/user-drafts/UserDraftsPage";

export const Route = createFileRoute("/admin/user-drafts")({
  head: () => ({ meta: [
    { title: "Create Card drafts — Project Joy Admin" },
    { name: "description", content: "Manage retained and retired Create Card drafts in Project Joy." },
    { property: "og:title", content: "Create Card drafts — Project Joy Admin" },
    { property: "og:description", content: "Manage retained and retired Create Card drafts in Project Joy." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: UserDraftsPage,
});