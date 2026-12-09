import { createFileRoute } from "@tanstack/react-router";
import { GeneratorsPanel } from "@/components/admin/platform-settings/GeneratorsPanel";

// The generator controls on a page of their own, so a staff member who holds
// individual generator permissions reaches them without the other platform
// settings. Every read and write is authorized on the server.
export const Route = createFileRoute("/admin/generators")({
  head: () => ({ meta: [
    { title: "Generators — Project Joy Admin" },
    { name: "description", content: "Project Joy generator management for authorized staff." },
    { property: "og:title", content: "Generators — Project Joy Admin" },
    { property: "og:description", content: "Project Joy generator management for authorized staff." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
    { name: "robots", content: "noindex, nofollow" },
  ] }),
  component: GeneratorsPanel,
});
