import { createFileRoute } from "@tanstack/react-router";
import { NotificationsPage } from "@/components/admin/notifications/NotificationsPage";
import { readNotifSearch } from "@/lib/admin/notifications";

export const Route = createFileRoute("/admin/notifications")({
  validateSearch: (search: Record<string, unknown>) => readNotifSearch(search),
  head: () => ({ meta: [
    { title: "Notifications — Project Joy Admin" },
    { name: "description", content: "Notification records written by the site. Staff only." },
    { property: "og:title", content: "Notifications — Project Joy Admin" },
    { property: "og:description", content: "Notification records written by the site. Staff only." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
    { name: "robots", content: "noindex, nofollow" },
  ] }),
  component: NotificationsPage,
});
