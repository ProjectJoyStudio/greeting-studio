import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

// The original file of one accounting document, saved straight to the person's disk. The request carries a
// one-time pass that the signed-in person received a moment ago: it is valid for a minute, for that person
// and that document only, and is used up here. The person's rights are then read from the database again
// on this very request (the Super Admin always; anyone else only with the individual rights to view and to
// download documents, and the right for every linked record), and the file must have passed the security
// check. The file is streamed: no storage address is given out and nothing is cached. Each download is
// written to the action history.
const query = z.object({ pass: z.string().regex(/^[0-9a-f]{64}$/) });

export const Route = createFileRoute("/api/accounting/document")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const parsed = query.safeParse({ pass: new URL(request.url).searchParams.get("pass") });
        if (!parsed.success) return new Response("Bad request", { status: 400 });
        try {
          const { documentDownload } = await import("@/lib/accounting/documents.server");
          return await documentDownload(parsed.data.pass);
        } catch (error) {
          console.error("Accounting document download failed.", error instanceof Error ? error.message : error);
          return new Response("Unavailable", { status: 500 });
        }
      },
    },
  },
});
