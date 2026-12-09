import { createFileRoute } from "@tanstack/react-router";
import { GeneratorIncidentsPage } from "@/components/admin/generator-incidents/GeneratorIncidentsPage";

// Generator incidents on a page of their own, apart from the generator
// settings. Every staff role may view it; every read and action is
// authorized on the server.
export const Route = createFileRoute("/admin/generator-incidents")({
  head: () => ({ meta: [
    { title: "Generator incidents — Project Joy Admin" },
    { name: "description", content: "Project Joy generator incident monitoring for staff." },
    { property: "og:title", content: "Generator incidents — Project Joy Admin" },
    { property: "og:description", content: "Project Joy generator incident monitoring for staff." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
    { name: "robots", content: "noindex, nofollow" },
  ] }),
  component: GeneratorIncidentsPage,
});
