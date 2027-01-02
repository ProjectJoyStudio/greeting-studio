// Server-only: creates one Live Card starting picture for one reserved paid
// attempt. The same code runs for the customer's own request and, when every
// permitted generator was busy, later from the shared generation queue.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { isQueueSignal } from "@/lib/admin/generators/failover";
import type { JobOutcome, JobView } from "@/lib/generation-queue/queue.server";
import { COLUMNS, toAsset, type Row } from "./card-asset";
import type { LiveCardResult } from "./types";

export interface LiveImageInput {
  prompt: string;
  requestId: string;
  aspectRatio: string;
  promptLang: string;
  sessionId: string;
  /** Personal photographs of this request; part of its stored identity, so the queue and every retry use the same ones. */
  photoIds?: string[];
}

export type QueuedLiveCardResult = LiveCardResult & { queued?: { jobId: string } };

export async function runLiveCardImage(data: LiveImageInput, userId: string): Promise<LiveCardResult> {
  // Every query below names the owner explicitly, so server rights never widen access.
  const context = { userId, supabase: supabaseAdmin };

    const { createLiveCardImage, LiveCardImageServiceError } = await import(
      "./image-service/service.server"
    );
    const { prepareCustomerImagePrompt } = await import("@/lib/ai/prompt-translate.server");
    const { liveCardsImageBucket } = await import("./env.server");
    const { withImageAttempt, ImageAttemptError } = await import("@/lib/image-attempts.server");
    return withImageAttempt<LiveCardResult>({
      userId: context.userId, product: "live_card", sessionKey: data.sessionId,
      requestId: data.requestId, identity: data.photoIds?.length ? { prompt: data.prompt, aspectRatio: data.aspectRatio, photoIds: data.photoIds } : { prompt: data.prompt, aspectRatio: data.aspectRatio },
      replay: async (id) => {
        const { data: existing } = await context.supabase.from("live_greeting_cards").select(COLUMNS)
          .eq("id", id).eq("user_id", context.userId).is("deleted_at", null).maybeSingle();
        if (!existing) return { ok: false, errorCode: "stored_result_unavailable", errorMessage: "The stored result is unavailable." };
        return { ok: true, card: await toAsset(existing as Row) };
      },
      run: async (attempt) => {
    // The project's storage provider is pinned before any paid work starts;
    // an unavailable pinned provider stops here instead of switching silently.
    const storage = await import("./storage.server");
    let storageRouting: "r2" | "legacy";
    try {
      storageRouting = await storage.pinnedRoutingForLiveSession(context.userId, data.sessionId);
      if (storageRouting === "r2") (await import("@/lib/storage/customer-files.server")).requireR2();
    } catch {
      return { ok: false, errorCode: "storage_failed", errorMessage: "Storage is temporarily unavailable." };
    }

    // Requested photographs are verified again from the stored files before anything is sent.
    let references = { urls: [] as string[], faces: 0 };
    if (data.photoIds?.length) {
      try {
        references = await (await import("@/lib/greeting-card/photos.server")).cardReferences(context.userId, data.sessionId, data.photoIds, "live_card");
      } catch (err) {
        const { photoErrorCode } = await import("@/lib/greeting-card/photo-scope");
        return { ok: false, errorCode: photoErrorCode(err), errorMessage: "Photo validation could not complete." };
      }
    }

    // Shared preparation — one prepared English prompt per attempt; the
    // customer's own description is stored beside it, unchanged.
    const translated = await prepareCustomerImagePrompt(data.prompt, attempt);

    let routed;
    try {
      routed = await createLiveCardImage({
        prompt: references.urls.length
          ? `${translated.english}\nCreate one static picture containing the requested people from the reference photographs. Preserve their facial resemblance as accurately as possible. No collage of separate outputs.`
          : translated.english,
        ...(references.urls.length ? { references } : {}),
        aspectRatio: data.aspectRatio,
        userId: context.userId,
        requestId: data.requestId,
        attempt,
      });
    } catch (err) {
      // Waiting for a generator is not a failure: nothing was sent, the attempt stays reserved.
      if (isQueueSignal(err)) throw err;
      if (err instanceof ImageAttemptError) throw err;
      const known = err instanceof LiveCardImageServiceError;
      return {
        ok: false,
        errorCode: known ? err.code : "unknown",
        errorMessage: err instanceof Error ? err.message : "The picture could not be created.",
      };
    }

    let bytes: Uint8Array;
    if (routed.bytes) {
      bytes = routed.bytes;
    } else {
      const res = await fetch(routed.url);
      if (!res.ok) {
        return { ok: false, errorCode: "download_failed", errorMessage: `Could not fetch the picture (${res.status}).` };
      }
      bytes = new Uint8Array(await res.arrayBuffer());
    }
    // A photo request may return another picture format than the engine's usual one: the stored file is named by its real bytes.
    let contentType = routed.contentType;
    let fileExtension = routed.fileExtension;
    if (references.urls.length) {
      if (bytes[0] === 0x89 && bytes[1] === 0x50) { contentType = "image/png"; fileExtension = "png"; }
      else if (bytes[0] === 0xff && bytes[1] === 0xd8) { contentType = "image/jpeg"; fileExtension = "jpg"; }
      else if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57 && bytes[9] === 0x45) { contentType = "image/webp"; fileExtension = "webp"; }
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    let bucket: string;
    let storagePath: string;
    try {
      ({ bucket, path: storagePath } = await storage.storeLiveSourceImage({
        routing: storageRouting, userId: context.userId, projectId: storage.liveProjectId(data.sessionId),
        legacyBucket: liveCardsImageBucket(), bytes, contentType, extension: fileExtension,
      }));
    } catch {
      // Nothing stored: no attempt is consumed and nothing is charged.
      return { ok: false, errorCode: "storage_failed", errorMessage: "The picture could not be stored." };
    }

    // Written with server rights: storage fields are server-only columns.
    const { data: row, error } = await supabaseAdmin
      .from("live_greeting_cards")
      .insert({
        id: attempt.id,
        user_id: context.userId,
        storage_routing: storageRouting,
        status: "not_selected",
        session_id: data.sessionId,
        aspect_ratio: data.aspectRatio,
        prompt: data.prompt,
        prompt_en: translated.english,
        prompt_lang: data.promptLang || null,
        source: "generated",
        generator_key: routed.generatorKey,
        generator_model: routed.generatorModel,
        storage_bucket: bucket,
        storage_path: storagePath,
        metadata: { aspect_ratio: data.aspectRatio, ...(data.photoIds?.length ? { reference_photo_ids: data.photoIds } : {}) },
      })
      .select(COLUMNS)
      .single();
    if (error || !row) {
      // R2 files are never deleted here; an unlinked R2 file stays visible to Storage Admin.
      if (bucket !== "r2") await supabaseAdmin.storage.from(bucket).remove([storagePath]);
      return { ok: false, errorCode: "db_failed", errorMessage: "Could not store the picture." };
    }

    // The held unit becomes consumed; completion does not deduct it again.
    await attempt.consume();
    // Origin record for AI content marking: this picture was made by a generator. Never interrupts the order.
    {
      const marking = await import("@/lib/content-marking/products.server");
      await marking.noteContentOperation({
        ...marking.contentKeys.liveImage(attempt.id), media: "image", kind: "ai_generate", operationKey: `live_card:image:${attempt.id}`,
        userId: context.userId, projectId: data.sessionId ?? null, provider: null, generator: routed.generatorKey ?? null,
      });
    }

    // Every picture of the same creation session stays available side by side
    // until the person picks one, so all variants can be compared. They belong
    // to one project — the cabinet never shows them as separate creations.
    return { ok: true, card: await toAsset(row as Row) };
      },
    });
}

/** The queue's view of one run. */
export async function liveImageJob(input: unknown, ownerId: string): Promise<JobOutcome> {
  const result = await runLiveCardImage(input as LiveImageInput, ownerId);
  if (result.ok) return { status: "completed", result: { ok: true, cardId: result.card.id } };
  // Another runner still holds this attempt: the job keeps its turn.
  if (result.errorCode === "generation_pending") return { status: "waiting" };
  const stored = { ok: false, errorCode: result.errorCode, errorMessage: result.errorMessage };
  if (result.errorCode === "generation_uncertain") return { status: "needs_review", code: result.errorCode, result: stored };
  if (result.errorCode === "no_generator") return { status: "unavailable", code: result.errorCode, result: stored };
  return { status: "failed", code: result.errorCode, result: stored };
}

/**
 * The customer's answer for a stored job. A finished job is answered from the
 * attempt reservation itself — that path never generates anything.
 */
export async function liveImageFromJob(view: JobView, input: LiveImageInput, userId: string): Promise<QueuedLiveCardResult> {
  if (view.status === "waiting" || view.status === "submitting") {
    return {
      ok: false,
      errorCode: "generation_queued",
      errorMessage: "All generators are busy. The request is stored and will be made as soon as one is free.",
      queued: { jobId: view.jobId },
    };
  }
  if (view.status === "completed") return runLiveCardImage(input, userId);
  const stored = view.result as { errorCode?: unknown; errorMessage?: unknown } | null;
  return {
    ok: false,
    errorCode: typeof stored?.errorCode === "string" ? stored.errorCode : view.status === "needs_review" ? "generation_uncertain" : (view.code ?? "generation_failed"),
    errorMessage: typeof stored?.errorMessage === "string" ? stored.errorMessage : "The generation did not complete.",
  };
}
