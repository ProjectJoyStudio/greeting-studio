// Server side of the animation step of the Live Greeting Cards section.
// Generation is asynchronous: the engine accepts the work, the record is stored
// immediately, and the person may leave the page while it finishes.

import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { AnimationResult, AnimationStatus, LiveCardAnimation } from "./types";

const COLUMNS =
  "id, status, source_card_id, source_bucket, source_path, prompt, prompt_en, duration_seconds, aspect_ratio, storage_bucket, storage_path, generator_key, prediction_id, error_code, error_message, created_at, session_id, credits_charged, metadata, charge_txn_id";

type Row = {
  id: string;
  status: string;
  source_card_id: string | null;
  source_bucket: string | null;
  source_path: string | null;
  prompt: string | null;
  prompt_en: string | null;
  duration_seconds: number | null;
  aspect_ratio: string | null;
  storage_bucket: string | null;
  storage_path: string | null;
  generator_key: string | null;
  prediction_id: string | null;
  error_code: string | null;
  error_message: string | null;
  created_at: string;
  session_id?: string | null;
  credits_charged?: number | null;
  metadata?: Record<string, unknown> | null;
  charge_txn_id?: string | null;
};

const STATUSES: AnimationStatus[] = ["preparing", "queued", "processing", "storing", "ready", "failed"];

async function toAnimation(row: Row): Promise<LiveCardAnimation> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { signLiveFile } = await import("./storage.server");
  const image = { data: { signedUrl: await signLiveFile(row.source_bucket, row.source_path, 60 * 60 * 12) } };
  const video = { data: { signedUrl: await signLiveFile(row.storage_bucket, row.storage_path, 60 * 60 * 12) } };
  void supabaseAdmin;
  return {
    id: row.id,
    status: (STATUSES.includes(row.status as AnimationStatus) ? row.status : "processing") as AnimationStatus,
    sourceCardId: row.source_card_id,
    sourceImageUrl: image?.data?.signedUrl ?? null,
    prompt: row.prompt ?? "",
    promptEnglish: row.prompt_en,
    durationSeconds: row.duration_seconds ?? 5,
    aspectRatio: row.aspect_ratio,
    videoUrl: video?.data?.signedUrl ?? null,
    errorCode: row.error_code,
    createdAt: row.created_at,
  };
}

/** Durations offered by the active engine — nothing is hardcoded in the page. */
export const getAnimationOptions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async (): Promise<{ durations: number[]; available: boolean }> => {
    const { availableDurations, resolveVideoGenerators } = await import("./generators/router.server");
    return { durations: availableDurations(), available: resolveVideoGenerators().length > 0 };
  });

/** Hands the chosen picture and the motion description to the animation engine. */
export const startLiveCardAnimation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: {
    cardId: string;
    prompt: string;
    promptLang?: string;
    durationSeconds?: number;
    sessionId?: string;
    expectedPrice?: number;
  }) => {
    const cardId = String(input?.cardId ?? "");
    if (!cardId) throw new Error("card_required");
    const prompt = String(input?.prompt ?? "").trim();
    if (prompt.length < 3) throw new Error("prompt_too_short");
    return {
      cardId,
      prompt: prompt.slice(0, 1000),
      promptLang: String(input?.promptLang ?? "").slice(0, 8),
      durationSeconds: Number(input?.durationSeconds ?? 0) || 0,
      sessionId: String(input?.sessionId ?? "").slice(0, 64) || null,
      expectedPrice: Number.isInteger(input?.expectedPrice) ? Number(input.expectedPrice) : -1,
    };
  })
  .handler(async ({ data, context }): Promise<AnimationResult> => {
    const { startVideoRequest } = await import("./generators/router.server");
    const { GeneratorError } = await import("./generators/contracts.server");
    const { translatePromptToEnglish } = await import("@/lib/ai/prompt-translate.server");
    const { liveCardsVideoResolution } = await import("./env.server");
    const { normaliseAnimationDuration } = await import("./duration-pricing");
    const requestId = crypto.randomUUID();

    const { data: card, error: cardError } = await context.supabase
      .from("live_greeting_cards")
      .select("id, storage_bucket, storage_path, aspect_ratio")
      .eq("id", data.cardId)
      .is("deleted_at", null)
      .single();
    if (cardError || !card) {
      return { ok: false, errorCode: "image_missing", errorMessage: "The source picture is not available." };
    }

    // The person's choice is used as it is; only impossible values are clamped.
    const duration = normaliseAnimationDuration(data.durationSeconds);

    // One live greeting card is animated once. A double click, a refresh or a
    // repeated request returns the animation that already exists instead of
    // starting — and paying for — a second one.
    const { data: existing } = await context.supabase
      .from("live_card_animations")
      .select(COLUMNS)
      .eq("user_id", context.userId)
      .eq("source_card_id", card.id)
      .in("status", ["preparing", "queued", "processing", "storing", "ready"])
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (existing) {
      return { ok: true, animation: await toAnimation(existing as Row) };
    }

    // The price is taken before the paid provider request is created; the
    // wallet is locked in the database, so the balance can never go negative.
    const { chargeAnimation, refundCharge } = await import("./charge.server");
    const charged = await chargeAnimation(context.userId, data.expectedPrice, duration, false);
    if (!charged.ok) {
      return {
        ok: false,
        errorCode: charged.error,
        errorMessage: charged.error === "price_changed" ? "The price has changed." : "Not enough credits for this animation.",
        ...(charged.price !== undefined ? { price: charged.price } : {}),
      };
    }
    const price = charged.price;

    // Universal translation layer — the engine only ever receives English.
    const translated = await translatePromptToEnglish(data.prompt, "animation");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const signed = { data: { signedUrl: await (await import("./storage.server")).signLiveFile(card.storage_bucket, card.storage_path, 60 * 60 * 2) } };
    const imageUrl = signed.data?.signedUrl;
    if (!imageUrl) {
      await refundCharge(context.userId, charged.chargeId, "image_missing");
      return { ok: false, errorCode: "image_missing", errorMessage: "The source picture could not be read." };
    }

    const base = {
      user_id: context.userId,
      session_id: data.sessionId,
      source_card_id: card.id,
      source_bucket: card.storage_bucket,
      source_path: card.storage_path,
      prompt: data.prompt,
      prompt_en: translated.english,
      prompt_lang: data.promptLang || null,
      duration_seconds: duration,
      aspect_ratio: card.aspect_ratio,
      resolution: liveCardsVideoResolution(),
      credits_charged: price,
      charge_txn_id: charged.chargeId,
    };

    try {
      const routed = await startVideoRequest({
        imageUrl,
        prompt: translated.english,
        durationSeconds: duration,
        aspectRatio: card.aspect_ratio ?? "1:1",
        resolution: liveCardsVideoResolution(),
      });
      const { data: row, error } = await supabaseAdmin
        .from("live_card_animations")
        .insert({
          ...base,
          status: "queued",
          generator_key: routed.generatorKey,
          generator_model: routed.generatorModel,
          prediction_id: routed.jobId,
        })
        .select(COLUMNS)
        .single();
      if (error || !row) {
        await refundCharge(context.userId, charged.chargeId, "db_failed");
        return { ok: false, errorCode: "db_failed", errorMessage: error?.message ?? "Could not store the animation." };
      }
      const { logLiveCardEvent } = await import("./lifecycle.server");
      await logLiveCardEvent({
        actorUserId: context.userId,
        ownerUserId: context.userId,
        animationId: row.id,
        stage: "generation_started",
        detail: {
          requestId,
          userId: context.userId,
          generator: routed.generatorKey,
          model: routed.generatorModel,
          requestedDurationSeconds: data.durationSeconds || null,
          selectedDurationSeconds: duration,
          sentDurationSeconds: duration,
          status: "queued",
        },
      });
      return { ok: true, animation: await toAnimation(row as Row) };
    } catch (err) {
      const known = err instanceof GeneratorError;
      const errorCode = known ? err.code : "unknown";
      const errorMessage = err instanceof Error ? err.message : "The animation could not be started.";
      // Nothing was produced — the credits go straight back.
      await refundCharge(context.userId, charged.chargeId, errorCode);
      // A refused engine request is a technical state of the same project, not
      // a new creation of the person: no card is written, so nothing extra can
      // ever appear in the personal cabinet. The attempt is kept in the
      // administrator's activity log instead, with everything needed to trace it.
      const { logLiveCardEvent } = await import("./lifecycle.server");
      await logLiveCardEvent({
        actorUserId: context.userId,
        ownerUserId: context.userId,
        animationId: null,
        stage: "failed",
        ok: false,
        detail: {
          requestId,
          step: "generation",
          sourceCardId: card.id,
          sessionId: data.sessionId,
          selectedDurationSeconds: duration,
          errorCode,
          errorMessage,
        },
      });

      return { ok: false, errorCode, errorMessage };
    }
  });

/**
 * Reads the current state of one animation and, once the engine is done,
 * stores the finished video in the dedicated video storage.
 */
export const refreshLiveCardAnimation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { animationId: string }) => {
    const animationId = String(input?.animationId ?? "");
    if (!animationId) throw new Error("animation_required");
    return { animationId };
  })
  .handler(async ({ data, context }): Promise<AnimationResult> => {
    const { data: row, error } = await context.supabase
      .from("live_card_animations")
      .select(COLUMNS)
      .eq("id", data.animationId)
      .single();
    if (error || !row) {
      return { ok: false, errorCode: "not_found", errorMessage: "The animation was not found." };
    }
    const current = row as Row;
    if (current.status === "ready" || current.status === "failed" || !current.prediction_id) {
      return { ok: true, animation: await toAnimation(current) };
    }

    const { pollVideoRequest } = await import("./generators/router.server");
    const progress = await pollVideoRequest(current.generator_key ?? "", current.prediction_id);

    type AnimationPatch = {
      status: string;
      storage_bucket?: string;
      storage_path?: string;
      error_code?: string;
      error_message?: string;
      sound_enabled?: boolean;
      completed_at?: string;
    };

    async function save(patch: AnimationPatch): Promise<AnimationResult> {
      // A generation that ends technically without a video must never keep the
      // customer's credits. The refund happens exactly once, and the record
      // remembers it, so a repeated poll can never pay twice.
      // The amount comes only from the recorded charge transaction, and the
      // database refunds each charge once — whatever the row says.
      const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
      await db
        .from("live_card_animations")
        .update(patch as never)
        .eq("id", current.id)
        .eq("user_id", context.userId);
      if (patch.status === "failed") {
        const { refundFailedAnimation } = await import("./charge.server");
        await refundFailedAnimation(current.id, patch.error_code ?? "generation_failed");
      }
      const { data: updated } = await context.supabase
        .from("live_card_animations")
        .select(COLUMNS)
        .eq("id", current.id)
        .single();
      return { ok: true, animation: await toAnimation((updated ?? current) as Row) };
    }

    if (progress.state === "queued") return save({ status: "queued" });
    if (progress.state === "processing") return save({ status: "processing" });
    if (progress.state === "failed") {
      return save({
        status: "failed",
        error_code: progress.errorCode,
        error_message: progress.errorMessage,
        completed_at: new Date().toISOString(),
      });
    }

    // Succeeded — move the finished video into its own storage.
    const { liveCardsVideoBucket } = await import("./env.server");
    const bucket = liveCardsVideoBucket();
    const res = await fetch(progress.url);
    if (!res.ok) {
      return save({
        status: "failed",
        error_code: "download_failed",
        error_message: `Could not fetch the animation (${res.status}).`,
      });
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    // Project Joy never keeps the sound the engine invents by itself.
    const { stripAudioTrack } = await import("./mp4-audio.server");
    const silent = stripAudioTrack(bytes);
    const { readMp4DurationSeconds } = await import("./mp4-duration.server");
    const deliveredDuration = readMp4DurationSeconds(bytes);
    // Stored at the project's provider (same as its source picture); an R2
    // animation uses one exact key, so a repeated poll never duplicates it.
    let storagePath: string;
    let bucketUsed: string;
    try {
      const st = await import("./storage.server");
      ({ bucket: bucketUsed, path: storagePath } = await st.storeLiveAnimation({
        sourceBucket: current.source_bucket, sourcePath: current.source_path, ownerId: context.userId,
        animationId: current.id, legacyBucket: bucket, bytes: silent, contentType: progress.contentType, extension: progress.fileExtension,
      }));
    } catch (err) {
      const { logLiveCardEvent } = await import("./lifecycle.server");
      await logLiveCardEvent({
        actorUserId: context.userId,
        animationId: current.id,
        stage: "failed",
        ok: false,
        detail: { step: "storage_upload", error: err instanceof Error ? err.message : "storage_failed" },
      });
      return save({ status: "failed", error_code: "storage_failed", error_message: "The animation could not be stored." });
    }
    const { logLiveCardEvent } = await import("./lifecycle.server");
    await logLiveCardEvent({
      actorUserId: context.userId,
      ownerUserId: context.userId,
      animationId: current.id,
      stage: "generation_completed",
      detail: {
        bucket: bucketUsed,
        path: storagePath,
        model: current.generator_key,
        selectedDurationSeconds: current.duration_seconds,
        returnedDurationSeconds: deliveredDuration,
        durationMismatch:
          deliveredDuration !== null &&
          current.duration_seconds !== null &&
          Math.abs(deliveredDuration - current.duration_seconds) > 0.75,
      },
    });
    return save({
      status: "ready",
      storage_bucket: bucketUsed,
      storage_path: storagePath,
      sound_enabled: false,
      completed_at: new Date().toISOString(),
    });
  });

/** Animations of the current creation session, newest first. */
export const listLiveCardAnimations = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input?: { sessionId?: string }) => ({
    sessionId: String(input?.sessionId ?? "").slice(0, 64) || null,
  }))
  .handler(async ({ data, context }): Promise<LiveCardAnimation[]> => {
    let query = context.supabase
      .from("live_card_animations")
      .select(COLUMNS)
      .is("deleted_at", null)
      // A delivered card has finished its life; it is never restored into the
      // creation page as an editable animation again.
      .is("delivered_at", null);
    if (data.sessionId) query = query.eq("session_id", data.sessionId);
    const { data: rows, error } = await query.order("created_at", { ascending: false }).limit(20);
    if (error || !rows) return [];
    return Promise.all((rows as Row[]).map(toAnimation));
  });

/**
 * Starts the same animation again after a failure. The existing record is
 * reused, so one generation never produces two cards in the account.
 */
export const retryLiveCardAnimation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { animationId: string }) => {
    const animationId = String(input?.animationId ?? "");
    if (!animationId) throw new Error("animation_required");
    return { animationId };
  })
  .handler(async ({ data, context }): Promise<AnimationResult> => {
    const { data: row } = await context.supabase
      .from("live_card_animations")
      .select(COLUMNS)
      .eq("id", data.animationId)
      .eq("user_id", context.userId)
      .is("deleted_at", null)
      .maybeSingle();
    const current = row as Row | null;
    if (!current) return { ok: false, errorCode: "not_found", errorMessage: "The animation was not found." };
    if (current.status !== "failed") return { ok: true, animation: await toAnimation(current) };
    if (!current.source_bucket || !current.source_path) {
      return { ok: false, errorCode: "image_missing", errorMessage: "The source picture is not available." };
    }

    const { startVideoRequest } = await import("./generators/router.server");
    const { liveCardsVideoResolution } = await import("./env.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const signed = { data: { signedUrl: await (await import("./storage.server")).signLiveFile(current.source_bucket, current.source_path, 60 * 60 * 2) } };
    const imageUrl = signed.data?.signedUrl;
    if (!imageUrl) {
      return { ok: false, errorCode: "image_missing", errorMessage: "The source picture could not be read." };
    }

    // The failed attempt was refunded, so a new attempt is a new paid
    // operation with its own recorded charge.
    // The retry is charged only at the price the customer originally agreed
    // to (the recorded charge); if the saved price changed since, it refuses.
    const isRegeneration = Boolean((current.metadata as { regeneration?: boolean } | null)?.regeneration);
    let agreedPrice = -1;
    if (current.charge_txn_id) {
      const { data: txn } = await supabaseAdmin
        .from("credit_transactions")
        .select("amount")
        .eq("id", current.charge_txn_id)
        .maybeSingle();
      agreedPrice = Math.abs(Number((txn as { amount: number } | null)?.amount ?? -1));
    }
    const { chargeAnimation, refundCharge } = await import("./charge.server");
    const charged = await chargeAnimation(context.userId, agreedPrice, current.duration_seconds ?? 5, isRegeneration);
    const retryPrice = charged.ok ? charged.price : 0;
    if (!charged.ok) {
      return { ok: false, errorCode: charged.error, errorMessage: "Not enough credits for this animation." };
    }

    try {
      const routed = await startVideoRequest({
        imageUrl,
        prompt: current.prompt_en ?? current.prompt ?? "",
        durationSeconds: current.duration_seconds ?? 5,
        aspectRatio: current.aspect_ratio ?? "1:1",
        resolution: liveCardsVideoResolution(),
      });
      const { data: updated } = await supabaseAdmin
        .from("live_card_animations")
        .update({
          charge_txn_id: charged.chargeId,
          credits_charged: retryPrice,
          metadata: { ...(current.metadata ?? {}), refunded: false },
          status: "queued",
          generator_key: routed.generatorKey,
          generator_model: routed.generatorModel,
          prediction_id: routed.jobId,
          error_code: null,
          error_message: null,
          completed_at: null,
        })
        .eq("id", current.id)
        .select(COLUMNS)
        .single();
      const { logLiveCardEvent } = await import("./lifecycle.server");
      await logLiveCardEvent({
        actorUserId: context.userId,
        ownerUserId: context.userId,
        animationId: current.id,
        stage: "generation_started",
        detail: { retry: true, generator: routed.generatorKey },
      });
      return { ok: true, animation: await toAnimation((updated ?? current) as Row) };
    } catch (err) {
      await refundCharge(context.userId, charged.chargeId, "retry_failed");
      const errorMessage = err instanceof Error ? err.message : "The animation could not be started.";
      return { ok: false, errorCode: "retry_failed", errorMessage };
    }
  });

// ---------------------------------------------------------------------------
// One live card project = one selected start image. Its very first animation
// fixes the length of the project; every further animation of the same picture
// is a paid regeneration of that same project, never a new creation.
// ---------------------------------------------------------------------------

export interface LiveCardAnimationProject {
  /** The length chosen for the first animation; null while none exists yet. */
  lockedDuration: number | null;
  /** Successful animations that followed the first one. */
  regenerationsUsed: number;
  regenerationsLeft: number;
  canRegenerate: boolean;
  price: number;
  max: number;
}

/** Loads every animation row of one start image, oldest first. */
async function projectRows(
  context: { supabase: any; userId: string },
  cardId: string,
): Promise<Row[]> {
  const { data } = await context.supabase
    .from("live_card_animations")
    .select(COLUMNS)
    .eq("user_id", context.userId)
    .eq("source_card_id", cardId)
    .is("deleted_at", null)
    .order("created_at", { ascending: true })
    .limit(30);
  return (data ?? []) as Row[];
}

function projectState(rows: Row[], prices: { animation_regeneration: number; max_regenerations: number }): LiveCardAnimationProject {
  const ready = rows.filter((row) => row.status === "ready");
  const used = Math.max(0, ready.length - 1);
  const max = prices.max_regenerations;
  return {
    lockedDuration: ready.length ? ready[0]?.duration_seconds ?? null : null,
    regenerationsUsed: used,
    regenerationsLeft: Math.max(0, max - used),
    canRegenerate: ready.length > 0 && used < max,
    price: prices.animation_regeneration,
    max,
  };
}

async function currentPrices() {
  const { liveCardPrices } = await import("./charge.server");
  return liveCardPrices();
}

/** Everything the page needs to show the locked length and the regeneration budget. */
export const getLiveCardAnimationProject = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { cardId: string }) => {
    const cardId = String(input?.cardId ?? "");
    if (!cardId) throw new Error("card_required");
    return { cardId };
  })
  .handler(async ({ data, context }): Promise<LiveCardAnimationProject> =>
    projectState(await projectRows(context, data.cardId), await currentPrices()),
  );

/**
 * Creates one more animation of the SAME start image, with the SAME length,
 * for a flat price. The previous successful animation is never touched, so a
 * technical failure can not destroy what the customer already has.
 */
export const regenerateLiveCardAnimation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { cardId: string; prompt: string; promptLang?: string; sessionId?: string; expectedPrice?: number }) => {
    const cardId = String(input?.cardId ?? "");
    if (!cardId) throw new Error("card_required");
    const prompt = String(input?.prompt ?? "").trim();
    if (prompt.length < 3) throw new Error("prompt_too_short");
    return {
      cardId,
      prompt: prompt.slice(0, 1000),
      promptLang: String(input?.promptLang ?? "").slice(0, 8),
      sessionId: String(input?.sessionId ?? "").slice(0, 64) || null,
      expectedPrice: Number.isInteger(input?.expectedPrice) ? Number(input.expectedPrice) : -1,
    };
  })
  .handler(async ({ data, context }): Promise<AnimationResult> => {
    const rows = await projectRows(context, data.cardId);
    const state = projectState(rows, await currentPrices());
    const ready = rows.filter((row) => row.status === "ready");
    if (!ready.length || state.lockedDuration === null) {
      return { ok: false, errorCode: "no_original", errorMessage: "There is no finished animation yet." };
    }
    if (!state.canRegenerate) {
      return { ok: false, errorCode: "regeneration_limit", errorMessage: "The regeneration limit is reached." };
    }

    // A regeneration that is already running is returned as it is: one
    // operation is charged exactly once, whatever the customer clicks.
    const pending = rows.find((row) =>
      ["preparing", "queued", "processing", "storing"].includes(row.status),
    );
    if (pending) return { ok: true, animation: await toAnimation(pending) };

    const original = ready[0]!;
    if (!original.source_bucket || !original.source_path) {
      return { ok: false, errorCode: "image_missing", errorMessage: "The source picture is not available." };
    }
    // The length belongs to the project, never to the request.
    const duration = state.lockedDuration;
    const { chargeAnimation, refundCharge } = await import("./charge.server");
    const charged = await chargeAnimation(context.userId, data.expectedPrice, duration, true);
    const price = charged.ok ? charged.price : state.price;
    if (!charged.ok) {
      return {
        ok: false,
        errorCode: charged.error,
        errorMessage: "Not enough credits for this regeneration.",
      };
    }

    const refund = async (reason: string) => {
      await refundCharge(context.userId, charged.chargeId, reason);
    };

    const { startVideoRequest } = await import("./generators/router.server");
    const { GeneratorError } = await import("./generators/contracts.server");
    const { translatePromptToEnglish } = await import("@/lib/ai/prompt-translate.server");
    const { liveCardsVideoResolution } = await import("./env.server");
    const { logLiveCardEvent } = await import("./lifecycle.server");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const signed = { data: { signedUrl: await (await import("./storage.server")).signLiveFile(original.source_bucket, original.source_path, 60 * 60 * 2) } };
    const imageUrl = signed.data?.signedUrl;
    if (!imageUrl) {
      await refund("image_missing");
      return { ok: false, errorCode: "image_missing", errorMessage: "The source picture could not be read." };
    }

    // The freshly edited movement description is always the one that is sent.
    const translated = await translatePromptToEnglish(data.prompt, "animation");

    try {
      const routed = await startVideoRequest({
        imageUrl,
        prompt: translated.english,
        durationSeconds: duration,
        aspectRatio: original.aspect_ratio ?? "1:1",
        resolution: liveCardsVideoResolution(),
      });
      const { data: row, error } = await supabaseAdmin
        .from("live_card_animations")
        .insert({
          user_id: context.userId,
          session_id: data.sessionId ?? original.session_id ?? null,
          source_card_id: data.cardId,
          source_bucket: original.source_bucket,
          source_path: original.source_path,
          prompt: data.prompt,
          prompt_en: translated.english,
          prompt_lang: data.promptLang || null,
          duration_seconds: duration,
          aspect_ratio: original.aspect_ratio,
          resolution: liveCardsVideoResolution(),
          credits_charged: price,
          charge_txn_id: charged.chargeId,
          status: "queued",
          generator_key: routed.generatorKey,
          generator_model: routed.generatorModel,
          prediction_id: routed.jobId,
          metadata: { regeneration: true },
        })
        .select(COLUMNS)
        .single();
      if (error || !row) {
        await refund("db_failed");
        return { ok: false, errorCode: "db_failed", errorMessage: error?.message ?? "Could not store the animation." };
      }
      await logLiveCardEvent({
        actorUserId: context.userId,
        ownerUserId: context.userId,
        animationId: (row as Row).id,
        stage: "generation_started",
        detail: {
          regeneration: true,
          regenerationNumber: state.regenerationsUsed + 1,
          generator: routed.generatorKey,
          lockedDurationSeconds: duration,
        },
      });
      return { ok: true, animation: await toAnimation(row as Row) };
    } catch (err) {
      const known = err instanceof GeneratorError;
      const errorCode = known ? err.code : "unknown";
      // Primary and backup are one single operation: nothing was produced, so
      // the whole price goes back and no regeneration is counted.
      await refund(errorCode);
      await logLiveCardEvent({
        actorUserId: context.userId,
        ownerUserId: context.userId,
        animationId: null,
        stage: "failed",
        ok: false,
        detail: { step: "regeneration", sourceCardId: data.cardId, errorCode },
      });
      return {
        ok: false,
        errorCode,
        errorMessage: err instanceof Error ? err.message : "The animation could not be started.",
      };
    }
  });
