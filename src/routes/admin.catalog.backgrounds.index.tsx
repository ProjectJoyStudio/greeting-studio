import { createFileRoute } from "@tanstack/react-router";
import { BackgroundLibraryPage } from "@/components/admin/catalog-mgmt/BackgroundLibraryPage";

export const Route = createFileRoute("/admin/catalog/backgrounds/")({
  head: () => ({
    meta: [
      { title: "Catalog Backgrounds — Project Joy" },
      { name: "description", content: "Manage greeting backgrounds in the Project Joy catalog." },
      { property: "og:title", content: "Catalog Backgrounds — Project Joy" },
      { property: "og:description", content: "Manage greeting backgrounds in the Project Joy catalog." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: BackgroundLibraryPage,
});