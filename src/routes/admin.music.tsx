import { createFileRoute } from "@tanstack/react-router";

import { MusicPage } from "@/components/admin/music/MusicPage";

export const Route = createFileRoute("/admin/music")({
  head: () => ({
    meta: [
      { title: "Music library — Project Joy Admin" },
      { name: "description", content: "Manage Project Joy library tracks, instrumental and vocal music drafts, and recorded provider attempts." },
      { property: "og:title", content: "Music library — Project Joy Admin" },
      { property: "og:description", content: "Private music drafts and publication controls for the existing Project Joy music library." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: MusicPage,
});
