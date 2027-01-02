import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { LiveCardAsset, LiveCardResult } from "./types";
import { validateImageRequestId } from "@/lib/image-attempt-policy";

import { COLUMNS, toAsset, type Row } from "./card-asset";
import { parsePhotoIds } from "./photo-ids";

/** Creates the artwork through the internal routing layer and stores it. */
export const generateLiveCardImage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { prompt: string; requestId: string; aspectRatio?: string; promptLang?: string; sessionId?: string; photoIds?: string[] }) => {
    const prompt = String(input?.prompt ?? "").trim();
    if (prompt.length < 3) throw new Error("prompt_too_short");
    const ratio = String(input?.aspectRatio ?? "1:1");
    const photoIds = parsePhotoIds(input?.photoIds);
    return {
      // Absent for a photo-free picture, so such a request is stored exactly as before.
      ...(photoIds.length ? { photoIds } : {}),
      prompt: prompt.slice(0, 1000),
      requestId: validateImageRequestId(String(input?.requestId ?? "")),
      aspectRatio: ["1:1", "4:5", "9:16", "16:9"].includes(ratio) ? ratio : "1:1",
      promptLang: String(input?.promptLang ?? "").slice(0, 8),
      sessionId: String(input?.sessionId ?? "").slice(0, 64) || null,
    };
  })
  .handler(async ({ data, context }): Promise<LiveCardResult> => {
    if (!data.sessionId) return { ok: false, errorCode: "session_required", errorMessage: "No creation session." };
    const { runQueuedJob } = await import("@/lib/generation-queue/queue.server");
    const { liveImageFromJob } = await import("./live-image.server");
    const input = { ...data, sessionId: data.sessionId };
    let view;
    try {
      // The request id of this paid attempt is the job's identity.
      view = await runQueuedJob({
        functionId: "live_cards.start_image",
        ownerId: context.userId,
        product: "live_card",
        subject: data.sessionId,
        attemptId: data.requestId,
        input,
        // The attempt reservation refuses a second provider request for this id.
        resumable: true,
      });
    } catch {
      return { ok: false, errorCode: "generation_queue_unavailable", errorMessage: "The request could not be stored; nothing was sent." };
    }
    return liveImageFromJob(view, input, context.userId);
  });


/** Stores a picture the person uploaded themselves in the same section storage. */
export const uploadLiveCardImage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { fileBase64: string; contentType: string; prompt?: string; aspectRatio?: string; sessionId?: string }) => {
    const fileBase64 = String(input?.fileBase64 ?? "");
    if (!fileBase64) throw new Error("file_required");
    if (fileBase64.length > 14_000_000) throw new Error("file_too_large");
    const contentType = String(input?.contentType ?? "image/png");
    if (!/^image\/(png|jpe?g|webp)$/.test(contentType)) throw new Error("unsupported_type");
    return {
      fileBase64,
      contentType,
      prompt: String(input?.prompt ?? "").slice(0, 1000),
      aspectRatio: String(input?.aspectRatio ?? "1:1"),
      sessionId: String(input?.sessionId ?? "").slice(0, 64) || null,
    };
  })
  .handler(async ({ data, context }): Promise<LiveCardResult> => {
    const { liveCardsImageBucket } = await import("./env.server");
    const storage = await import("./storage.server");
    let storageRouting: "r2" | "legacy";
    try {
      storageRouting = await storage.pinnedRoutingForLiveSession(context.userId, data.sessionId);
    } catch {
      return { ok: false, errorCode: "storage_failed", errorMessage: "Storage is temporarily unavailable." };
    }
    const binary = atob(data.fileBase64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);

    const ext = data.contentType === "image/png" ? "png" : data.contentType === "image/webp" ? "webp" : "jpg";
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    let bucket: string;
    let storagePath: string;
    try {
      ({ bucket, path: storagePath } = await storage.storeLiveSourceImage({
        routing: storageRouting, userId: context.userId, projectId: storage.liveProjectId(data.sessionId),
        legacyBucket: liveCardsImageBucket(), bytes, contentType: data.contentType, extension: ext,
      }));
    } catch {
      return { ok: false, errorCode: "storage_failed", errorMessage: "The picture could not be stored." };
    }

    const { data: row, error } = await supabaseAdmin
      .from("live_greeting_cards")
      .insert({
        user_id: context.userId,
        storage_routing: storageRouting,
        status: "not_selected",
        session_id: data.sessionId,
        aspect_ratio: data.aspectRatio,
        prompt: data.prompt,
        source: "upload",
        storage_bucket: bucket,
        storage_path: storagePath,
        metadata: { aspect_ratio: data.aspectRatio },
      })
      .select(COLUMNS)
      .single();
    if (error || !row) {
      if (bucket !== "r2") await supabaseAdmin.storage.from(bucket).remove([storagePath]);
      return { ok: false, errorCode: "db_failed", errorMessage: "Could not store the picture." };
    }

    return { ok: true, card: await toAsset(row as Row) };
  });

/** The person's own live greeting cards, newest first. */
export const listOwnLiveCards = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input?: { sessionId?: string }) => ({
    sessionId: String(input?.sessionId ?? "").slice(0, 64) || null,
  }))
  .handler(async ({ data: input, context }): Promise<LiveCardAsset[]> => {
    let query = context.supabase
      .from("live_greeting_cards")
      .select(COLUMNS)
      .is("deleted_at", null);
    if (input.sessionId) query = query.eq("session_id", input.sessionId);
    const { data, error } = await query
      .order("created_at", { ascending: false })
      .limit(40);
    if (error || !data) return [];
    return Promise.all((data as Row[]).map(toAsset));
  });

/**
 * Marks a picture as the one the person wants to bring to life. It becomes the
 * current image of the live greeting card and is the input of the animation
 * phase, which is connected in the next step.
 */
export const selectLiveCardImage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { cardId: string }) => {
    const cardId = String(input?.cardId ?? "");
    if (!cardId) throw new Error("card_required");
    return { cardId };
  })
  .handler(async ({ data, context }): Promise<LiveCardResult> => {
    const { data: row, error } = await context.supabase
      .from("live_greeting_cards")
      .update({ status: "selected" })
      .eq("id", data.cardId)
      .is("deleted_at", null)
      .select(COLUMNS)
      .single();

    // Selecting a source preserves every other generated variant in this order.
    if(row?.session_id) {
      const previous = await context.supabase.from("live_greeting_cards").update({status:"not_selected"})
        .eq("user_id",context.userId).eq("session_id",row.session_id).eq("status","selected").neq("id",row.id).is("deleted_at",null);
      if(previous.error) throw new Error(previous.error.message);
    }
    if (error || !row) {
      return { ok: false, errorCode: "db_failed", errorMessage: error?.message ?? "Could not select the picture." };
    }
    return { ok: true, card: await toAsset(row as Row) };
  });

/**
 * "Generate another" preserves the source as an unselected order variant.
 * Only explicit project deletion starts the recycle-bin lifecycle.
 */
export const discardLiveCardImage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { cardId: string }) => {
    const cardId = String(input?.cardId ?? "");
    if (!cardId) throw new Error("card_required");
    return { cardId };
  })
  .handler(async ({ data, context }): Promise<{ ok: boolean }> => {
    // "Generate another" is not an explicit project deletion.
    const { error } = await context.supabase.from("live_greeting_cards")
      .update({ status: "not_selected" }).eq("id", data.cardId)
      .eq("user_id", context.userId).is("deleted_at", null);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/**
 * Tells the creation page whether its active session is already closed: the
 * live greeting card of that session was finalized and successfully delivered
 * (downloaded or shared). Nothing is deleted — the session reference is simply
 * no longer an editable workspace, so the page starts a new one.
 */
export const getLiveCardSessionStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input?: { sessionId?: string }) => ({
    sessionId: String(input?.sessionId ?? "").slice(0, 64) || null,
  }))
  .handler(async ({ data, context }): Promise<{ closed: boolean }> => {
    if (!data.sessionId) return { closed: false };
    const { data: rows } = await context.supabase
      .from("live_card_animations")
      .select("id")
      .eq("user_id", context.userId)
      .eq("session_id", data.sessionId)
      .not("delivered_at", "is", null)
      .limit(1);
    return { closed: Boolean(rows?.length) };
  });

/**
 * Removes one unfinished live greeting project that never reached the
 * animation: every start-image variant of that creation session leaves the
 * account together, exactly as one single project. Nothing is destroyed — the
 * pictures stay in the recycle bin for the configured retention period.
 */
export const discardLiveCardSession = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { sessionId: string }) => {
    const sessionId = String(input?.sessionId ?? "").slice(0, 64);
    if (!sessionId) throw new Error("session_required");
    return { sessionId };
  })
  .handler(async ({ data, context }): Promise<{ ok: boolean }> => {
    const { changeLiveTrash } = await import("./retention.server");
    await changeLiveTrash(context.userId, data.sessionId, context.userId, false);
    return { ok: true };
  });
