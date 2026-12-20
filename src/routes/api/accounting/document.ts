import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

// The original file of one accounting document, for a signed-in person whose rights are read from the
// database on this very request (the Super Admin always; anyone else only with the individual rights to
// view and to download documents). The file is streamed as a download: no storage address is ever given
// out, nothing is cached, and a revoked right stops the next request. Each download is written to the
// action history.
const query = z.object({ id: z.string().uuid() });

export const Route = createFileRoute("/api/accounting/document")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const parsed = query.safeParse({ id: new URL(request.url).searchParams.get("id") });
        if (!parsed.success) return new Response("Bad request", { status: 400 });
        const { bearerUser } = await import("@/lib/support/assist-media.server");
        const viewer = await bearerUser(request);
        if (!viewer) return new Response("Unauthorized", { status: 401 });
        try {
          const { documentDownload } = await import("@/lib/accounting/documents.server");
          return await documentDownload(viewer, parsed.data.id);
        } catch (error) {
          console.error("Accounting document download failed.", error instanceof Error ? error.message : error);
          return new Response("Unavailable", { status: 500 });
        }
      },
    },
  },
});
