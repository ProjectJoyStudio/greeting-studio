import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { PlatformSettingsPage } from "@/components/admin/platform-settings/PlatformSettingsPage";

const cleanupSearch = z.object({
  cleanupPage: z.number().optional(), cleanupQuery: z.string().optional(),
  cleanupStatus: z.string().optional(), cleanupProduct: z.string().optional(),
  cleanupTrigger: z.string().optional(), cleanupFrom: z.string().optional(),
  cleanupTo: z.string().optional(), cleanupTests: z.boolean().optional(),
  showcaseFilesPage: z.number().optional(),
});

export const Route = createFileRoute("/admin/platform-settings")({
  validateSearch: (raw) => cleanupSearch.safeParse(raw).data ?? {},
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