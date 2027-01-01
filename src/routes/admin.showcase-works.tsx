import { createFileRoute } from "@tanstack/react-router";
import { ShowcaseWorksPage } from "@/components/admin/showcase/ShowcaseWorksPage";

export const Route = createFileRoute("/admin/showcase-works")({
  validateSearch: (search: Record<string, unknown>): { category?: string; page?: number } => ({
    ...(typeof search["category"] === "string" ? { category: search["category"] } : {}),
    ...(Number.isFinite(Number(search["page"])) ? { page: Math.max(1, Math.floor(Number(search["page"]))) } : {}),
  }),
  head: () => ({ meta: [
    { title: "Showcase Works — Project Joy Admin" },
    { name: "description", content: "Manage Project Joy demonstration works and their publication." },
    { property: "og:title", content: "Showcase Works — Project Joy" },
    { property: "og:description", content: "Project Joy showcase content management." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary_large_image" },
    { name: "robots", content: "noindex, nofollow" },
  ] }),
  component: ShowcaseWorksPage,
});