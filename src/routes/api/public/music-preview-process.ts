import { createFileRoute } from "@tanstack/react-router";

/** Optional external Preview scheduler only; no public/user credential is accepted. */
export const Route = createFileRoute("/api/public/music-preview-process")({
  server: { handlers: { POST: async ({ request }) => {
    const { authenticateMusicPreviewCallback } = await import("@/lib/music/preview-callback-auth.server");
    const failure = await authenticateMusicPreviewCallback(request, process.env["MUSIC_PREVIEW_CALLBACK_SECRET"]);
    if (failure) return failure;
    const { processMusicCallback } = await import("@/lib/music/process-callback.server");
    return processMusicCallback("preview");
  } } },
});