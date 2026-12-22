import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { RewardNotice } from "./reward-notice";

// The customer is always the signed-in session; no user ID comes from the browser.
export const listRewardNoticesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ notices: RewardNotice[] }> => {
    setResponseHeader("Cache-Control", "private, no-store");
    const { pendingRewardNotices } = await import("./reward-notice.server");
    try { return { notices: await pendingRewardNotices(context.userId) }; }
    catch { return { notices: [] }; }
  });

export const acknowledgeRewardNoticeFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ id: z.string().uuid() }))
  .handler(async ({ context, data }): Promise<{ ok: boolean }> => {
    setResponseHeader("Cache-Control", "private, no-store");
    const { acknowledgeRewardNotice } = await import("./reward-notice.server");
    return { ok: await acknowledgeRewardNotice(context.userId, data.id) };
  });
