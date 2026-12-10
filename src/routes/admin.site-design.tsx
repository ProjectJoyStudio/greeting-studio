import { createFileRoute } from "@tanstack/react-router";
import { SiteDesignPage } from "@/components/admin/site-design/SiteDesignPage";

// Website Design Studio. Opening the page proves nothing: every read and
// action is authorized on the server (Super Admin or the one studio permission).
export const Route = createFileRoute("/admin/site-design")({
  validateSearch: (search: Record<string, unknown>): { tab?: string } =>
    typeof search["tab"] === "string" ? { tab: search["tab"].slice(0, 20) } : {},
  head: () => ({ meta: [
    { title: "Website design — Project Joy Admin" },
    { name: "description", content: "Project Joy website themes, shared decoration library and design generator for staff." },
    { property: "og:title", content: "Website design — Project Joy Admin" },
    { property: "og:description", content: "Project Joy website themes, shared decoration library and design generator for staff." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
    { name: "robots", content: "noindex, nofollow" },
  ] }),
  component: SiteDesignPage,
});
