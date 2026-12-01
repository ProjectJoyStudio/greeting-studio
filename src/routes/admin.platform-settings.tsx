import { createFileRoute } from "@tanstack/react-router";
import { PlatformSettingsPage } from "@/components/admin/platform-settings/PlatformSettingsPage";

export const Route = createFileRoute("/admin/platform-settings")({
  head: () => ({ meta: [
    { title: "Platform settings & storage — Project Joy Admin" },
    { name: "description", content: "Project Joy platform administration, storage provider status and verified R2 to B2 backups." },
    { property: "og:title", content: "Platform settings & storage — Project Joy Admin" },
    { property: "og:description", content: "Project Joy platform administration and verified storage backup status." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: PlatformSettingsPage,
});