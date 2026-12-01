// Customer-uploaded PVG music: new files go straight to R2 (primary) through a
// server-issued signed PUT, then the server verifies size + SHA-256 and starts
// the automatic B2 copy. Legacy pvg-music references keep working unchanged.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const EXT = /^[a-z0-9]{1,5}$/;

async function assertOwnProject(supabase: { from: (t: string) => any }, projectId: string) {
  const { data } = await supabase.from("pvg_projects").select("id").eq("id", projectId).maybeSingle();
  if (!data) throw new Error("project_not_found");
}

export const requestCustomerMusicUpload = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z.object({
      projectId: z.string().uuid(),
      ext: z.string().regex(EXT),
      contentType: z.string().min(1).max(100).regex(/^audio\/[\w.+-]+$/),
    }).parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertOwnProject(context.supabase, data.projectId);
    const { pvgSignedUpload } = await import("@/lib/personal-video/storage.server");
    const name = `music-${crypto.randomUUID().slice(0, 12)}.${data.ext}`;
    return pvgSignedUpload(context.userId, data.projectId, "source", name, data.contentType);
  });

export const finalizeCustomerMusicUpload = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ projectId: z.string().uuid(), key: z.string().min(1).max(400) }).parse(d))
  .handler(async ({ data, context }) => {
    await assertOwnProject(context.supabase, data.projectId);
    const { adoptPvgUpload } = await import("@/lib/personal-video/storage.server");
    const stored = await adoptPvgUpload(data.key, context.userId, data.projectId);
    return { bucket: stored.bucket, path: stored.path };
  });
