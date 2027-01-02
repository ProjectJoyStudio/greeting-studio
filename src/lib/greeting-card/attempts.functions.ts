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
      const { data: found, error } = await context.supabase
        .from("user_card_attempt_sessions")
        .select("id, session_key, generation_package_id, attempts_used, extra_packs, paid_attempts, paid_credits, closed_at, purge_after, card_id, free_grant")
        .eq("user_id", context.userId).eq("session_key", data.sessionKey).maybeSingle();
      if (error) throw new Error("card_session_load_failed");
      let row = found;
      if (found?.generation_package_id) {
        const parent = await context.supabase.from("user_card_attempt_sessions").select("id, session_key, generation_package_id, attempts_used, extra_packs, paid_attempts, paid_credits, closed_at, purge_after, card_id, free_grant").eq("id", found.generation_package_id).eq("user_id", context.userId).single();
        if (parent.error) throw new Error("card_session_load_failed");
        row = parent.data;
      }
      if (row?.closed_at || (row?.purge_after && Date.parse(row.purge_after) <= Date.now())) throw new Error("card_session_closed");
      if (!row) {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const created = await supabaseAdmin.from("user_card_attempt_sessions").upsert({ user_id: context.userId, session_key: data.sessionKey }, { onConflict: "user_id,session_key", ignoreDuplicates: true });
        if (created.error) throw new Error("card_session_load_failed");
        return { ...attemptState(0, 0), cardId: null, freeGrant: false };
      }
      const free = row.free_grant ? FREE_FIRST_CARD_ATTEMPTS : 0;
      const selected = row.card_id ? await context.supabase.from("user_greeting_cards").select("id").eq("id",row.card_id).eq("user_id",context.userId).is("delivered_at",null).is("deleted_at",null).is("permanently_deleted_at",null).maybeSingle() : null;
      if (selected?.error) throw new Error("card_session_load_failed");
      return {
        ...attemptState(
row.attempts_used,
row.extra_packs,
free,
          { attempts: row.paid_attempts, credits: row.paid_credits },
        ),
        cardId: selected?.data?.id ?? null,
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
    }): Promise<{ sessionKey: string | null; attempts: CardAttemptState; freeGrant: boolean }> => {
      const card = await context.supabase.from("user_greeting_cards")
        .select("generation_package_id, attempt_session_key").eq("id", data.cardId).eq("user_id", context.userId)
        .is("deleted_at", null).is("delivered_at", null).is("permanently_deleted_at", null).single();
      if (card.error || !card.data) throw new Error("card_session_load_failed");
      let query = context.supabase.from("user_card_attempt_sessions")
        .select("session_key, attempts_used, extra_packs, paid_attempts, paid_credits, closed_at, purge_after, free_grant").eq("user_id", context.userId);
      query = card.data.generation_package_id ? query.eq("id", card.data.generation_package_id) : query.eq("session_key", card.data.attempt_session_key ?? "");
      const { data: row, error } = await query.single();
      if (error || !row || row.closed_at || (row.purge_after && Date.parse(row.purge_after)<=Date.now())) throw new Error("card_session_load_failed");
      return {
        sessionKey: row.session_key,
        freeGrant: Boolean(row.free_grant),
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
 * Buys the administrator-configured package of independent card generations. The credit is taken
 * with a conditional write, so a double click can never charge twice.
 */
export const buyCardAttemptPack = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { sessionKey: string; firstPackOnly?: boolean; expectedPrice?: number; expectedAttempts?: number; expectedPacks?: number }) => {
    const sessionKey = String(input?.sessionKey ?? "").slice(0, 64);
    if (!sessionKey) throw new Error("session_required");
    return {
      sessionKey,
      firstPackOnly: Boolean(input?.firstPackOnly),
      // The price and package size the customer saw and confirmed.
      expectedPrice: Number.isInteger(input?.expectedPrice) ? Number(input.expectedPrice) : -1,
      expectedAttempts: Number.isInteger(input?.expectedAttempts) ? Number(input.expectedAttempts) : -1,
      expectedPacks: Number.isInteger(input?.expectedPacks) ? Number(input.expectedPacks) : -1,
    };
  })
  .handler(
    async ({
      data,
      context,
    }): Promise<
      | { ok: true; attempts: CardAttemptState; balance: number }
      | { ok: false; errorCode: string; balance: number; price?: number; attempts?: number; sessionKey?: string }
    > => {
      // The wallet and the attempt package are locked together in the
      // database: price and pack size come from the server, a double click or
      // two parallel requests can never charge twice or lose a package.
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: raw, error } = await supabaseAdmin.rpc("buy_independent_card_package", {
        _user_id: context.userId,
        _session_key: data.sessionKey,
        _price: data.expectedPrice,
        _attempts_per_pack: data.expectedAttempts,
        _first_pack_only: data.firstPackOnly,
        _expected_packs: data.expectedPacks,
      });
      const r = (raw ?? {}) as { ok?: boolean; error?: string; balance?: number; price?: number; attempts?: number; sessionKey?: string };
      if (error || !r.ok) {
        return {
          ok: false,
          errorCode: r.error ?? "purchase_failed",
          balance: r.balance ?? 0,
          ...(r.sessionKey ? { sessionKey: r.sessionKey } : {}),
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
    const { data: row, error } = await context.supabase
      .from("user_card_attempt_sessions")
      .select("closed_at,purge_after")
      .eq("user_id", context.userId)
      .eq("session_key", data.sessionKey)
      .maybeSingle();
    if (error) throw new Error("card_session_load_failed");
    return { closed: Boolean(row?.closed_at || (row?.purge_after && Date.parse(row.purge_after)<=Date.now())) };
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
      const { data: available, error } = await context.supabase.rpc("open_card_allowances");
      if (error) throw new Error("card_session_load_failed");
      const row = available?.[0];
      if (!row) return { sessionKey: null, cardId: null, attempts: attemptState(0, 0) };
      return {
        sessionKey: row.session_key,
        cardId: row.card_id ?? null,
        attempts: attemptState(
row.attempts_used,
row.extra_packs,
0,
          { attempts: row.paid_attempts, credits: row.paid_credits },
        ),
      };
    },
  );

/**
 * First free Greeting Card of a newly registered account.
 *
 * The account-level entitlement (public.user_entitlements) stays the single
 * source of truth: the atomic `claim_first_free_card_atomic` database function
 * decides who may start, so rapid taps, reloads or a second device can never
 * produce two free cards. The grant unlocks exactly ONE generation for this
 * card creation and costs zero credits.
 */
export const startFreeFirstCard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { sessionKey: string; language?: string; captchaToken?: string }) => {
    const sessionKey = String(input?.sessionKey ?? "").slice(0, 64);
    if (!sessionKey) throw new Error("session_required");
    // One character over the limit survives so an oversized token is rejected, not truncated into a different one.
    const captchaToken = typeof input?.captchaToken === "string" ? input.captchaToken.slice(0, 2049) : "";
    return { sessionKey, language: String(input?.language ?? "en").slice(0, 5), ...(captchaToken ? { captchaToken } : {}) };
  })
  .handler(
    async ({
      data,
      context,
    }): Promise<
      { ok: true; attempts: CardAttemptState } | { ok: false; errorCode: string }
    > => {
      const { claimFreeCard } = await import('@/lib/entitlements/protection.server');
      const result = await claimFreeCard(context.userId, { sessionKey: data.sessionKey, language: data.language, ...(data.captchaToken ? { captchaToken: data.captchaToken } : {}) });
      if (!result.ok) return { ok: false, errorCode: result.errorCode };
      return {
        ok: true,
        attempts: attemptState(result.attemptsUsed, result.extraPacks, FREE_FIRST_CARD_ATTEMPTS,
          { attempts: result.paidAttempts, credits: result.paidCredits }),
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
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // The same session lock fences free-entitlement release against a new image reservation.
    const { data: released, error } = await supabaseAdmin.rpc("release_unused_card_free_attempt", {
      _user_id: context.userId, _session_key: data.sessionKey,
    });
    if (error) throw new Error("free_attempt_release_failed");
    return { released: released === true };
  });

/** Existing editor recovery action: lists persistent, still-available paid packages of this account. */
export const findInterruptedPaidCardSession = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: rows, error } = await context.supabase.rpc("open_card_allowances");
    if (error) throw new Error("card_session_load_failed");
    return { candidates: (rows ?? []).map(row => ({ sessionKey: row.session_key, cardId: row.card_id,
      attempts: attemptState(row.attempts_used, row.extra_packs, 0, { attempts: row.paid_attempts, credits: row.paid_credits }) })) };
  });

/** Paged account view of persistent paid allowance, separate from all card delivery contexts. */
export const listCardAllowancePackages = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((input: { page?: number }) => ({ page: Math.max(0, Math.floor(Number(input?.page) || 0)) }))
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await context.supabase.rpc("list_customer_card_allowances", { _offset: data.page * 25 });
    if (error) throw new Error("card_session_load_failed");
    return (rows ?? []).map(row => ({ sessionKey: row.session_key, attempts: attemptState(row.attempts_used,row.extra_packs,0,{attempts:row.paid_attempts,credits:row.paid_credits}) }));
  });

/** Read-only recovery of the exact admitted request; this function never contacts a provider. */
export const getPendingCardGeneration = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((input: { sessionKey: string }) => ({ sessionKey: String(input?.sessionKey ?? "").slice(0,64) }))
  .handler(async ({ data, context }) => {
    const order = await context.supabase.from("user_card_attempt_sessions").select("id,generation_package_id,closed_at").eq("user_id",context.userId).eq("session_key",data.sessionKey).single();
    if (order.error || order.data.closed_at || order.data.generation_package_id) throw new Error("card_session_load_failed");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const op = await supabaseAdmin.from("image_attempt_reservations").select("request_id,state").eq("user_id",context.userId).eq("product","create_card").eq("session_key",data.sessionKey).in("state",["reserved","submitting","uncertain"]).order("created_at",{ascending:false}).limit(1).maybeSingle();
    if (op.error) throw new Error("card_session_load_failed");
    let query = supabaseAdmin.from("generator_jobs").select("attempt_key,input,status").eq("owner_id",context.userId).eq("subject",data.sessionKey).eq("function_id","greeting_cards.image");
    query = op.data ? query.eq("attempt_key",op.data.request_id) : query.in("status",["waiting","submitting","needs_review"]);
    const job = await query.order("created_at",{ascending:false}).limit(1).maybeSingle();
    if (job.error) throw new Error("card_session_load_failed");
    if (!job.data) {
      if (op.data) throw new Error("card_session_load_failed");
      return null;
    }
    const input = job.data.input as { prompt?: string; photoIds?: string[]; keywords?: string[]; greetingText?: string; greetingMode?: string; language?: string } | null;
    if (!input?.prompt || !job.data.attempt_key) throw new Error("card_session_load_failed");
    return { requestId: job.data.attempt_key, uncertain: op.data?.state === "uncertain" || job.data.status === "needs_review",
      input: { prompt:input.prompt,photoIds:input.photoIds ?? [],keywords:input.keywords ?? [],greetingText:input.greetingText ?? "",greetingMode:input.greetingMode === "keywords" ? "keywords" as const : "manual" as const,language:input.language ?? "en" } };
  });
