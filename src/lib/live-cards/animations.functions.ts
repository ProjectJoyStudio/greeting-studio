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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuidOrNull(value: string | null | undefined): string | null {
  return value && UUID_RE.test(value) ? value : null;
}

type BeginResult = { ok?: boolean; error?: string; id?: string; created?: boolean; token?: string; price?: number; balance?: number };

/**
 * Sends a durably recorded and charged animation (only when this call holds
 * its submission token) and returns the stored row. A confirmed refusal of a
 * brand-new start is refunded and hidden, as before; an uncertain outcome keeps
 * the charge and the row for review and is never resent.
 */
async function sendRecorded(
  userId: string,
  begun: BeginResult,
  request: { imageUrl: string | null; prompt: string; durationSeconds: number; aspectRatio: string; resolution: string },
  hideOnRejection: boolean,
  log: Record<string, unknown>,
): Promise<AnimationResult> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { logLiveCardEvent } = await import("./lifecycle.server");
  const id = begun.id!;
  if (begun.token) {
    if (!request.imageUrl) {
      // Nothing can be sent: release the recorded charge as a confirmed refusal.
      await supabaseAdmin.from("live_card_animations")
        .update({ status: "failed", submission_state: "rejected", error_code: "image_missing", completed_at: new Date().toISOString() })
        .eq("id", id).eq("submission_token", begun.token).eq("submission_state", "pending");
      const { refundFailedAnimation } = await import("./charge.server");
      await refundFailedAnimation(id, "image_missing");
      if (hideOnRejection) await supabaseAdmin.from("live_card_animations").update({ status: "discarded" }).eq("id", id).eq("status", "failed");
      return { ok: false, errorCode: "image_missing", errorMessage: "The source picture could not be read." };
    }
    const { submitRecordedAnimation } = await import("./animation-submission.server");
    const sent = await submitRecordedAnimation({
      animationId: id,
      token: begun.token,
      request: { ...request, imageUrl: request.imageUrl },
    });
    await logLiveCardEvent({
      actorUserId: userId,
      ownerUserId: userId,
      animationId: id,
      // "queued": every permitted generator is busy; the charged animation
      // waits its turn and is sent by the background sweep. Nothing failed.
      stage: sent.outcome === "accepted" || sent.outcome === "queued" ? "generation_started" : "failed",
      ok: sent.outcome === "accepted" || sent.outcome === "not_owner" || sent.outcome === "queued",
      detail: { ...log, outcome: sent.outcome, generator: sent.generatorKey ?? null, errorCode: sent.errorCode ?? null },
    });
    if (sent.outcome === "rejected") {
      if (hideOnRejection) await supabaseAdmin.from("live_card_animations").update({ status: "discarded" }).eq("id", id).eq("status", "failed");
      return { ok: false, errorCode: sent.errorCode ?? "generation_failed", errorMessage: sent.errorMessage ?? "The animation could not be started." };
    }
  }
  const { data: row } = await supabaseAdmin.from("live_card_animations").select(COLUMNS).eq("id", id).eq("user_id", userId).single();
  if (!row) return { ok: false, errorCode: "not_found", errorMessage: "The animation was not found." };
  return { ok: true, animation: await toAnimation(row as Row) };
}

function beginFailure(r: BeginResult, fallback: string): AnimationResult {
  const errorCode = r.error ?? "charge_failed";
  return {
    ok: false,
    errorCode,
    errorMessage:
      errorCode === "price_changed" ? "The price has changed."
      : errorCode === "insufficient_credits" ? "Not enough credits for this animation."
      : errorCode === "needs_review" ? "An earlier attempt is being checked."
      : fallback,
    ...(r.price !== undefined ? { price: r.price } : {}),
  };
}

/** Durations offered by the active engine — nothing is hardcoded in the page. */
export const getAnimationOptions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async (): Promise<{ durations: number[]; available: boolean }> => {
    const { availableDurations, resolveVideoEngines } = await import("./generators/router.server");
    return { durations: availableDurations(), available: (await resolveVideoEngines()).length > 0 };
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
    requestId?: string;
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
      requestId: uuidOrNull(String(input?.requestId ?? "")),
    };
  })
  .handler(async ({ data, context }): Promise<AnimationResult> => {
    const { translatePromptToEnglish } = await import("@/lib/ai/prompt-translate.server");
    const { liveCardsVideoResolution } = await import("./env.server");
    const { normaliseAnimationDuration } = await import("./duration-pricing");
    const requestId = data.requestId ?? crypto.randomUUID();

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

    // Translation is free and sends nothing to an animation engine.
    const translated = await translatePromptToEnglish(data.prompt, "animation");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // One transaction: lock the card, reuse an existing operation (double
    // click, refresh, retry, another instance), or charge the saved price and
    // create the durable job. Nothing has been sent to an engine yet.
    const { data: begun, error: beginError } = await (supabaseAdmin as any).rpc("begin_live_card_animation", {
      _user_id: context.userId,
      _card_id: card.id,
      _request_key: requestId,
      _duration: duration,
      _expected_price: data.expectedPrice,
      _regeneration: false,
      _fields: {
        session_id: uuidOrNull(data.sessionId),
        prompt: data.prompt,
        prompt_en: translated.english,
        prompt_lang: data.promptLang || null,
        resolution: liveCardsVideoResolution(),
      },
    });
    const r = (begun ?? {}) as BeginResult;
    if (beginError || !r.ok || !r.id) return beginFailure(r, "The animation could not be started.");

    const imageUrl = r.token
      ? await (await import("./storage.server")).signLiveFile(card.storage_bucket, card.storage_path, 60 * 60 * 2)
      : null;
    return sendRecorded(
      context.userId,
      r,
      {
        imageUrl,
        prompt: translated.english,
        durationSeconds: duration,
        aspectRatio: card.aspect_ratio ?? "1:1",
        resolution: liveCardsVideoResolution(),
      },
      true,
      { requestId, step: "generation", sourceCardId: card.id, selectedDurationSeconds: duration, requestedDurationSeconds: data.durationSeconds || null },
    );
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
    // An added model is followed by the model identifier recorded when the
    // animation was sent, not by the model's settings as they are now.
    let recordedModel: string | null = null;
    if (current.generator_key?.startsWith("cx_")) {
      const { supabaseAdmin: admin } = await import("@/integrations/supabase/client.server");
      const { data: sent } = await admin.from("live_card_animations").select("generator_model").eq("id", current.id).maybeSingle();
      recordedModel = sent?.generator_model ?? null;
    }
    const progress = await pollVideoRequest(current.generator_key ?? "", current.prediction_id, recordedModel);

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
    // Origin record for AI content marking: a generator animated the project's picture.
    {
      const marking = await import("@/lib/content-marking/products.server");
      await marking.noteContentOperation({
        ...marking.contentKeys.liveAnimation(current.id), media: "video", kind: "ai_generate", operationKey: `live_card:animation:${current.id}`,
        userId: context.userId, projectId: current.session_id ?? null, generator: current.generator_key,
        ...(current.source_card_id ? { sources: [marking.contentKeys.liveImage(current.source_card_id)] } : {}),
      });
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

    const { liveCardsVideoResolution } = await import("./env.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // The retry is a new paid operation charged once, in the database, at the
    // price recorded for the original charge; it is refused while an earlier
    // send is unresolved or its previous charge was not refunded.
    const { data: begun, error: beginError } = await (supabaseAdmin as any).rpc("retry_live_card_animation_charge", {
      _user_id: context.userId,
      _animation_id: current.id,
      _request_key: crypto.randomUUID(),
    });
    const r = (begun ?? {}) as BeginResult;
    if (beginError || !r.ok || !r.id) return beginFailure(r, "The animation could not be started.");
    const imageUrl = r.token
      ? await (await import("./storage.server")).signLiveFile(current.source_bucket, current.source_path, 60 * 60 * 2)
      : null;
    return sendRecorded(
      context.userId,
      r,
      {
        imageUrl,
        prompt: current.prompt_en ?? current.prompt ?? "",
        durationSeconds: current.duration_seconds ?? 5,
        aspectRatio: current.aspect_ratio ?? "1:1",
        resolution: liveCardsVideoResolution(),
      },
      false,
      { retry: true },
    );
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
    const { translatePromptToEnglish } = await import("@/lib/ai/prompt-translate.server");
    const { liveCardsVideoResolution } = await import("./env.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const translated = await translatePromptToEnglish(data.prompt, "animation");
    const { data: begun, error: beginError } = await (supabaseAdmin as any).rpc("begin_live_card_animation", {
      _user_id: context.userId,
      _card_id: data.cardId,
      _request_key: crypto.randomUUID(),
      _duration: duration,
      _expected_price: data.expectedPrice,
      _regeneration: true,
      _fields: {
        session_id: uuidOrNull(data.sessionId ?? original.session_id ?? null),
        source_bucket: original.source_bucket,
        source_path: original.source_path,
        aspect_ratio: original.aspect_ratio,
        prompt: data.prompt,
        prompt_en: translated.english,
        prompt_lang: data.promptLang || null,
        resolution: liveCardsVideoResolution(),
      },
    });
    const r = (begun ?? {}) as BeginResult;
    if (beginError || !r.ok || !r.id) return beginFailure(r, "Not enough credits for this regeneration.");
    const imageUrl = r.token
      ? await (await import("./storage.server")).signLiveFile(original.source_bucket, original.source_path, 60 * 60 * 2)
      : null;
    return sendRecorded(
      context.userId,
      r,
      {
        imageUrl,
        prompt: translated.english,
        durationSeconds: duration,
        aspectRatio: original.aspect_ratio ?? "1:1",
        resolution: liveCardsVideoResolution(),
      },
      true,
      { regeneration: true, regenerationNumber: state.regenerationsUsed + 1, lockedDurationSeconds: duration },
    );
  });
