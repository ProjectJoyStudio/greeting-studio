import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

// One picture or video of the project of a running joint assistance session, for the
// operator of that session only. The signed-in operator, the session, its time limit,
// the customer's presence and the permission are checked on every request, so nothing
// here can be opened after the session ended.
const query = z.object({
  s: z.string().uuid(),
  r: z.string().regex(/^(main|(variant|person|scene|photo|video|decor):[0-9a-f-]{36}|paper:(-1|[0-9]{1,3}))$/),
});

export const Route = createFileRoute("/api/support/assist-media")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const parsed = query.safeParse({ s: url.searchParams.get("s"), r: url.searchParams.get("r") });
        if (!parsed.success) return new Response("Bad request", { status: 400 });
        const media = await import("@/lib/support/assist-media.server");
        const viewer = await media.bearerUser(request);
        if (!viewer) return new Response("Unauthorized", { status: 401 });
        return media.assistMediaResponse(viewer, parsed.data.s, parsed.data.r);
      },
    },
  },
});
