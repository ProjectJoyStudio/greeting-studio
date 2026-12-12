import { createFileRoute } from "@tanstack/react-router";
import { GiftCardDesignsPage } from "@/components/admin/gift-cards/GiftCardDesignsPage";

// Gift card design library. Opening the page proves nothing: every read and
// action is authorized on the server (Super Admin or the one library permission).
export const Route = createFileRoute("/admin/gift-cards")({
  head: () => ({ meta: [
    { title: "Gift cards — Project Joy Admin" },
    { name: "description", content: "Project Joy gift card design library for staff." },
    { property: "og:title", content: "Gift cards — Project Joy Admin" },
    { property: "og:description", content: "Project Joy gift card design library for staff." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
    { name: "robots", content: "noindex, nofollow" },
  ] }),
  component: GiftCardDesignsPage,
});
