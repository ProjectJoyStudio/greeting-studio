import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  liveCardAttemptState,
  type LiveCardAttemptState,
} from "./attempts";
import { parsePhotoIds } from "./photo-ids";

/** Current attempt package of one live greeting card creation session. */
export const getLiveCardAttempts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { sessionKey: string }) => {
    const sessionKey = String(input?.sessionKey ?? "").slice(0, 64);
    if (!sessionKey) throw new Error("session_required");
    return { sessionKey };
  })
  .handler(async ({ data, context }): Promise<LiveCardAttemptState> => {
    const { data: row } = await context.supabase
      .from("live_card_attempt_sessions")
      .select("attempts_used, packs_purchased, paid_attempts")
      .eq("user_id", context.userId)
      .eq("session_key", data.sessionKey)
      .maybeSingle();
    if (!row) return liveCardAttemptState(0, 0);
    return liveCardAttemptState(row.attempts_used, row.packs_purchased, row.paid_attempts);
  });

/**
 * Buys one package of three start-image attempts for a single credit. The
 * wallet is locked inside the database, so a double click, a refresh or a
 * repeated request can never charge twice.
 */
export const buyLiveCardAttemptPack = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { sessionKey: string; expectedPrice?: number; expectedAttempts?: number; photoIds?: string[]; aspectRatio?: string }) => {
    const sessionKey = String(input?.sessionKey ?? "").slice(0, 64);
    if (!sessionKey) throw new Error("session_required");
    const ratio = String(input?.aspectRatio ?? "1:1");
    return {
      sessionKey,
      // The photographs the first picture of this package will use; checked before any charge.
      photoIds: parsePhotoIds(input?.photoIds),
      aspectRatio: ["1:1", "4:5", "9:16", "16:9"].includes(ratio) ? ratio : "1:1",
      expectedPrice: Number.isInteger(input?.expectedPrice) ? Number(input.expectedPrice) : -1,
      expectedAttempts: Number.isInteger(input?.expectedAttempts) ? Number(input.expectedAttempts) : -1,
    };
  })
  .handler(
    async ({
      data,
      context,
    }): Promise<
      | { ok: true; attempts: LiveCardAttemptState; balance: number }
      | { ok: false; errorCode: string; balance: number; price?: number }
    > => {
      if (data.photoIds.length) {
        const { livePhotoProblem } = await import("./photos.server");
        const problem = await livePhotoProblem(context.userId, data.sessionKey, data.photoIds, data.aspectRatio);
        // Nothing was charged; the balance is not part of this answer.
        if (problem) return { ok: false, errorCode: problem, balance: 0 };
      }
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: result, error } = await supabaseAdmin.rpc("buy_live_card_attempt_pack", {
        _user_id: context.userId,
        _session_key: data.sessionKey,
        _price: data.expectedPrice,
        _attempts_per_pack: data.expectedAttempts,
      });
      if (error) return { ok: false, errorCode: "charge_failed", balance: 0 };
      const payload = (result ?? {}) as {
        ok?: boolean;
        error?: string;
        balance?: number;
        packs?: number;
        used?: number;
        paid_attempts?: number;
        price?: number;
      };
      if (!payload.ok) {
        return {
          ok: false,
          errorCode: payload.error ?? "insufficient_credits",
          balance: payload.balance ?? 0,
          ...(payload.price !== undefined ? { price: payload.price } : {}),
        };
      }
      return {
        ok: true,
        attempts: liveCardAttemptState(payload.used ?? 0, payload.packs ?? 0, payload.paid_attempts ?? 0),
        balance: payload.balance ?? 0,
      };
    },
  );
