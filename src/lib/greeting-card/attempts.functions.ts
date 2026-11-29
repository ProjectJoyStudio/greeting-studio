import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  attemptState,
  FREE_FIRST_CARD_ATTEMPTS,
  type CardAttemptState,
} from "./attempts";

/** Reads (and creates on first use) the attempt counter of one card creation. */
export const getCardAttempts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { sessionKey: string }) => {
    const sessionKey = String(input?.sessionKey ?? "").slice(0, 64);
    if (!sessionKey) throw new Error("session_required");
    return { sessionKey };
  })
  .handler(
    async ({
      data,
      context,
    }): Promise<CardAttemptState & { cardId: string | null; freeGrant: boolean }> => {
      const { data: row } = await context.supabase
        .from("user_card_attempt_sessions")
        .select("attempts_used, extra_packs, paid_attempts, paid_credits, closed_at, card_id, free_grant")
        .eq("user_id", context.userId)
        .eq("session_key", data.sessionKey)
        .maybeSingle();
      // A finished card order keeps its history, but never funds a new card.
      if (row?.closed_at) return { ...attemptState(0, 0), cardId: null, freeGrant: false };
      if (!row) {
        await context.supabase
          .from("user_card_attempt_sessions")
          .insert({ user_id: context.userId, session_key: data.sessionKey })
          .select("id")
          .maybeSingle();
        return { ...attemptState(0, 0), cardId: null, freeGrant: false };
      }
      const free = row.free_grant ? FREE_FIRST_CARD_ATTEMPTS : 0;
      return {
        ...attemptState(
row.attempts_used,
row.extra_packs,
free,
          { attempts: row.paid_attempts, credits: row.paid_credits },
        ),
        cardId: row.card_id ?? null,
        freeGrant: Boolean(row.free_grant),
      };
    },
  );

/**
 * Continue from the personal cabinet: finds the attempt package that belongs to
 * one specific unfinished card, so its remaining attempts come back with it.
 */
export const getAttemptsForCard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { cardId: string }) => {
    const cardId = String(input?.cardId ?? "").slice(0, 60);
    if (!cardId) throw new Error("card_required");
    return { cardId };
  })
  .handler(
    async ({
      data,
      context,
    }): Promise<{ sessionKey: string | null; attempts: CardAttemptState }> => {
      const { data: row } = await context.supabase
        .from("user_card_attempt_sessions")
        .select("session_key, attempts_used, extra_packs, paid_attempts, paid_credits, closed_at, free_grant")
        .eq("user_id", context.userId)
        .eq("card_id", data.cardId)
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!row || row.closed_at) return { sessionKey: null, attempts: attemptState(0, 0) };
      return {
        sessionKey: row.session_key,
        attempts: attemptState(
row.attempts_used,
row.extra_packs,
row.free_grant ? FREE_FIRST_CARD_ATTEMPTS : 0,
          { attempts: row.paid_attempts, credits: row.paid_credits },
        ),
      };
    },
  );


/**
 * Buys one more package of attempts for a single credit. The credit is taken
 * with a conditional write, so a double click can never charge twice.
 */
export const buyCardAttemptPack = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { sessionKey: string; firstPackOnly?: boolean; expectedPrice?: number; expectedAttempts?: number }) => {
    const sessionKey = String(input?.sessionKey ?? "").slice(0, 64);
    if (!sessionKey) throw new Error("session_required");
    return {
      sessionKey,
      firstPackOnly: Boolean(input?.firstPackOnly),
      // The price and package size the customer saw and confirmed.
      expectedPrice: Number.isInteger(input?.expectedPrice) ? Number(input.expectedPrice) : -1,
      expectedAttempts: Number.isInteger(input?.expectedAttempts) ? Number(input.expectedAttempts) : -1,
    };
  })
  .handler(
    async ({
      data,
      context,
    }): Promise<
      | { ok: true; attempts: CardAttemptState; balance: number }
      | { ok: false; errorCode: string; balance: number; price?: number; attempts?: number }
    > => {
      // The wallet and the attempt package are locked together in the
      // database: price and pack size come from the server, a double click or
      // two parallel requests can never charge twice or lose a package.
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: raw, error } = await supabaseAdmin.rpc("buy_card_attempt_pack", {
        _user_id: context.userId,
        _session_key: data.sessionKey,
        _price: data.expectedPrice,
        _attempts_per_pack: data.expectedAttempts,
        _first_pack_only: data.firstPackOnly,
      });
      const r = (raw ?? {}) as { ok?: boolean; error?: string; balance?: number; price?: number; attempts?: number };
      if (error || !r.ok) {
        return {
          ok: false,
          errorCode: r.error ?? "purchase_failed",
          balance: r.balance ?? 0,
          ...(r.price !== undefined ? { price: r.price } : {}),
          ...(r.attempts !== undefined ? { attempts: r.attempts } : {}),
        };
      }
      const { data: row } = await supabaseAdmin
        .from("user_card_attempt_sessions")
        .select("attempts_used, extra_packs, free_grant, paid_attempts, paid_credits")
        .eq("user_id", context.userId)
        .eq("session_key", data.sessionKey)
        .maybeSingle();
      return {
        ok: true,
        attempts: attemptState(
          row?.attempts_used ?? 0,
          row?.extra_packs ?? 0,
          row?.free_grant ? FREE_FIRST_CARD_ATTEMPTS : 0,
          { attempts: row?.paid_attempts ?? 0, credits: row?.paid_credits ?? 0 },
        ),
        balance: r.balance ?? 0,
      };
    },
  );

/**
 * Tells the creation page whether its active card order is already finished.
 * A closed order is history: the page starts a fresh session instead.
 */
export const getCardSessionStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input?: { sessionKey?: string }) => ({
    sessionKey: String(input?.sessionKey ?? "").slice(0, 64),
  }))
  .handler(async ({ data, context }): Promise<{ closed: boolean }> => {
    if (!data.sessionKey) return { closed: false };
    const { data: row } = await context.supabase
      .from("user_card_attempt_sessions")
      .select("closed_at")
      .eq("user_id", context.userId)
      .eq("session_key", data.sessionKey)
      .maybeSingle();
    return { closed: Boolean(row?.closed_at) };
  });

/**
 * Recovery for browsers whose sessionStorage is unavailable or was evicted:
 * finds the user's most recent unfinished, already-paid card package so the
 * page can continue it instead of starting (and charging) a new one.
 */
export const getOpenPaidCardSession = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(
    async ({
      context,
    }): Promise<{ sessionKey: string | null; cardId: string | null; attempts: CardAttemptState }> => {
      const { data: row } = await context.supabase
        .from("user_card_attempt_sessions")
        .select("session_key, attempts_used, extra_packs, paid_attempts, paid_credits, card_id, closed_at, free_grant")
        .eq("user_id", context.userId)
        .is("closed_at", null)
        .gt("extra_packs", 0)
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!row) return { sessionKey: null, cardId: null, attempts: attemptState(0, 0) };
      return {
        sessionKey: row.session_key,
        cardId: row.card_id ?? null,
        attempts: attemptState(
row.attempts_used,
row.extra_packs,
row.free_grant ? FREE_FIRST_CARD_ATTEMPTS : 0,
          { attempts: row.paid_attempts, credits: row.paid_credits },
        ),
      };
    },
  );

/**
 * First free Greeting Card of a newly registered account.
 *
 * The account-level entitlement (public.user_entitlements) stays the single
 * source of truth: the atomic `claim_first_free_greeting` database function
 * decides who may start, so rapid taps, reloads or a second device can never
 * produce two free cards. The grant unlocks exactly ONE generation for this
 * card creation and costs zero credits.
 */
export const startFreeFirstCard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { sessionKey: string; language?: string }) => {
    const sessionKey = String(input?.sessionKey ?? "").slice(0, 64);
    if (!sessionKey) throw new Error("session_required");
    return { sessionKey, language: String(input?.language ?? "en").slice(0, 5) };
  })
  .handler(
    async ({
      data,
      context,
    }): Promise<
      { ok: true; attempts: CardAttemptState } | { ok: false; errorCode: string }
    > => {
      const { data: session } = await context.supabase
        .from("user_card_attempt_sessions")
        .select("id, attempts_used, extra_packs, paid_attempts, paid_credits, closed_at, free_grant")
        .eq("user_id", context.userId)
        .eq("session_key", data.sessionKey)
        .maybeSingle();
      if (session?.closed_at) return { ok: false, errorCode: "session_closed" };

      // Idempotent: a second tap on the same card creation never claims twice.
      if (session?.free_grant) {
        return {
          ok: true,
          attempts: attemptState(
session.attempts_used,
session.extra_packs,
FREE_FIRST_CARD_ATTEMPTS,
          { attempts: session.paid_attempts, credits: session.paid_credits },
        ),
        };
      }

      const { data: rows, error } = await context.supabase.rpc("claim_first_free_greeting", {
        _product_type: "card",
        _language: data.language,
        _configuration: { source: "create_card_free_first", product_type: "card" },
      });
      if (error) {
        return {
          ok: false,
          errorCode: error.message.includes("already_used") ? "already_used" : "claim_failed",
        };
      }
      const orderId = (Array.isArray(rows) ? rows[0]?.order_id : null) ?? null;

      // Attempt grants are written only with server rights.
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      if (session?.id) {
        await supabaseAdmin
          .from("user_card_attempt_sessions")
          .update({
            free_grant: true,
            free_order_id: orderId,
            updated_at: new Date().toISOString(),
          })
          .eq("id", session.id);
      } else {
        await supabaseAdmin.from("user_card_attempt_sessions").insert({
          user_id: context.userId,
          session_key: data.sessionKey,
          free_grant: true,
          free_order_id: orderId,
        });
      }

      return {
        ok: true,
        attempts: attemptState(
session?.attempts_used ?? 0,
session?.extra_packs ?? 0,
FREE_FIRST_CARD_ATTEMPTS,
          { attempts: session?.paid_attempts ?? 0, credits: session?.paid_credits ?? 0 },
        ),
      };
    },
  );

/**
 * A technical generation failure must never burn the one free card: as long as
 * no picture was successfully stored for this creation, the account-level
 * entitlement is released again and the customer can simply retry for free.
 */
export const releaseFreeFirstCard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { sessionKey: string }) => ({
    sessionKey: String(input?.sessionKey ?? "").slice(0, 64),
  }))
  .handler(async ({ data, context }): Promise<{ released: boolean }> => {
    if (!data.sessionKey) return { released: false };
    const { data: session } = await context.supabase
      .from("user_card_attempt_sessions")
      .select("id, attempts_used, free_grant, free_order_id")
      .eq("user_id", context.userId)
      .eq("session_key", data.sessionKey)
      .maybeSingle();
    // A successful picture already exists: the free right stays used.
    if (!session?.free_grant || session.attempts_used > 0) return { released: false };

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    if (session.free_order_id) {
      // Only the server marks the free order as failed (no picture was ever
      // stored); customers cannot change order status themselves.
      await supabaseAdmin
        .from("orders")
        .update({ status: "failed" } as never)
        .eq("id", session.free_order_id)
        .eq("user_id", context.userId)
        .in("status", ["queued", "draft"]);
      const { error } = await context.supabase.rpc("release_first_free_greeting", {
        _order_id: session.free_order_id,
      });
      if (error) return { released: false };
    }
    await supabaseAdmin
      .from("user_card_attempt_sessions")
      .update({ free_grant: false, free_order_id: null, updated_at: new Date().toISOString() })
      .eq("id", session.id);
    return { released: true };
  });

/**
 * Mobile-resume recovery, narrowly scoped.
 *
 * Finds ONLY the paid attempt packages that can be the just-interrupted card
 * start: same signed-in user, paid, still open, not a single successful picture
 * yet and created within the last few hours. Old unfinished cabinet drafts
 * always have at least one stored picture (attempts_used > 0) and are therefore
 * never returned here — they stay reachable through "Continue" only.
 */
const INTERRUPTED_WINDOW_MS = 6 * 60 * 60 * 1000;

export const findInterruptedPaidCardSession = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(
    async ({
      context,
    }): Promise<{
      candidates: { sessionKey: string; cardId: string | null; attempts: CardAttemptState }[];
    }> => {
      const since = new Date(Date.now() - INTERRUPTED_WINDOW_MS).toISOString();
      const { data: rows } = await context.supabase
        .from("user_card_attempt_sessions")
        .select("session_key, attempts_used, extra_packs, paid_attempts, paid_credits, card_id, free_grant, updated_at")
        .eq("user_id", context.userId)
        .is("closed_at", null)
        .eq("attempts_used", 0)
        .gt("extra_packs", 0)
        .gte("updated_at", since)
        .order("updated_at", { ascending: false })
        .limit(3);
      return {
        candidates: (rows ?? []).map((row) => ({
          sessionKey: row.session_key,
          cardId: row.card_id ?? null,
          attempts: attemptState(
row.attempts_used,
row.extra_packs,
row.free_grant ? FREE_FIRST_CARD_ATTEMPTS : 0,
          { attempts: row.paid_attempts, credits: row.paid_credits },
        ),
        })),
      };
    },
  );
