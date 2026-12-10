import { createFileRoute } from "@tanstack/react-router";
import { AnnouncementTickerPage } from "@/components/admin/announcement-ticker/AnnouncementTickerPage";

// Announcement ticker management. Opening the page proves nothing: every read
// and action is authorized on the server (Super Admin or the ticker permission).
export const Route = createFileRoute("/admin/announcement-ticker")({
  head: () => ({ meta: [
    { title: "Announcement ticker — Project Joy Admin" },
    { name: "description", content: "Project Joy announcement ticker management for staff." },
    { property: "og:title", content: "Announcement ticker — Project Joy Admin" },
    { property: "og:description", content: "Project Joy announcement ticker management for staff." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
    { name: "robots", content: "noindex, nofollow" },
  ] }),
  component: AnnouncementTickerPage,
});
