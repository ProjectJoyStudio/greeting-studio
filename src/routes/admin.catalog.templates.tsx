import { createFileRoute } from "@tanstack/react-router";
import { EditableTemplatesPage } from "@/components/admin/catalog-mgmt/EditableTemplatesPage";

export const Route = createFileRoute("/admin/catalog/templates")({
  head: () => ({
    meta: [
      { title: "Editable Templates — Project Joy" },
      { name: "description", content: "Manage the editable templates of the free Create Your Own Card editor." },
      { property: "og:title", content: "Editable Templates — Project Joy" },
      { property: "og:description", content: "Manage the editable templates of the free Create Your Own Card editor." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: EditableTemplatesPage,
});
