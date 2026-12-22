import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { REWARD_LANGS, type RewardNotice } from "./reward-notice";

const lang = z.enum(REWARD_LANGS);

// The customer is always the signed-in session; no user ID comes from the browser.
export const listRewardNoticesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ lang }))
  .handler(async ({ context, data }): Promise<{ notices: RewardNotice[] }> => {
    setResponseHeader("Cache-Control", "private, no-store");
    const { pendingRewardNotices } = await import("./reward-notice.server");
    try { return { notices: await pendingRewardNotices(context.userId, data.lang) }; }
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

// Translates the reason of the customer's own reward into their language, once per language.
export const translateRewardReasonFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ id: z.string().uuid(), lang }))
  .handler(async ({ context, data }): Promise<{ text: string | null }> => {
    setResponseHeader("Cache-Control", "private, no-store");
    const { translateRewardReason } = await import("./reward-notice.server");
    return { text: await translateRewardReason(context.userId, data.id, data.lang) };
  });
