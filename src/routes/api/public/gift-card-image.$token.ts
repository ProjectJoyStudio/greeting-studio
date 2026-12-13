import { createFileRoute } from "@tanstack/react-router";

/**
 * The picture messaging apps show for a gift link: the frozen front artwork of
 * the gift behind an ACTIVE link token. The artwork never holds text, so the
 * sender's greeting is not in it. The token is the only key and is not logged.
 */
export const Route = createFileRoute("/api/public/gift-card-image/$token")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const headers = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" };
        try {
          const { sharedGiftImage } = await import("@/lib/gift-cards/share.server");
          const image = await sharedGiftImage(params.token);
          if (!image) return new Response("Not found", { status: 404, headers });
          return new Response(new Blob([image.bytes as BlobPart], { type: image.contentType }), { headers });
        } catch {
          return new Response("Unavailable", { status: 503, headers });
        }
      },
    },
  },
});
