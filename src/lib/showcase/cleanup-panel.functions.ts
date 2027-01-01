import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";

export const getShowcaseCleanupPanel = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ page: z.number().int().min(1).max(100000).default(1) }).parse(input))
  .handler(async ({ data, context }) => {
    const { requireShowcase } = await import("./showcase.server");
    await requireShowcase(context);
    const { loadShowcaseCleanupPanel } = await import("./cleanup-panel.server");
    return loadShowcaseCleanupPanel(data.page);
  });

export const saveShowcaseCleanup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    enabled: z.boolean(), retentionDays: z.number().int().min(1).max(3650).nullable(),
  }).refine((value) => !value.enabled || value.retentionDays !== null).parse(input))
  .handler(async ({ data, context }) => {
    const { requireShowcase } = await import("./showcase.server");
    await requireShowcase(context);
    const { saveShowcaseCleanupSettings } = await import("./cleanup-panel.server");
    return saveShowcaseCleanupSettings(context.userId, data.enabled, data.retentionDays);
  });
