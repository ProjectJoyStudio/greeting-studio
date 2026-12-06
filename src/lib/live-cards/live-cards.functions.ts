import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { LiveCardAsset, LiveCardResult } from "./types";
import { validateImageRequestId } from "@/lib/image-attempt-policy";

const COLUMNS =
  "id, status, prompt, prompt_en, source, session_id, aspect_ratio, generator_key, generator_model, storage_bucket, storage_path, duration_seconds, price_credits, video_storage_bucket, video_storage_path, video_status, created_at";

type Row = {
  id: string;
  status: string;
  prompt: string | null;
  prompt_en: string | null;
  session_id: string | null;
  aspect_ratio: string | null;
  generator_key: string | null;
  generator_model: string | null;
  source: string | null;
  storage_bucket: string;
  storage_path: string;
  duration_seconds: number | null;
  price_credits: number | null;
  video_storage_bucket: string | null;
  video_storage_path: string | null;
  video_status: string | null;
  created_at: string;
};

async function toAsset(row: Row): Promise<LiveCardAsset> {
  const { signLiveFile } = await import("./storage.server");
  const signed = { data: { signedUrl: await signLiveFile(row.storage_bucket, row.storage_path, 60 * 60 * 12) } };
  const videoUrl = await signLiveFile(row.video_storage_bucket, row.video_storage_path, 60 * 60 * 12);
  const video = videoUrl ? { data: { signedUrl: videoUrl } } : null;
  return {
    id: row.id,
    status: row.status,
    prompt: row.prompt ?? "",
    promptEnglish: row.prompt_en ?? null,
    sessionId: row.session_id ?? null,
    aspectRatio: row.aspect_ratio ?? null,
    generatorKey: row.generator_key ?? null,
    selected: row.status === "selected" || row.status === "image_selected",
    source: row.source === "upload" ? "upload" : "generated",
    createdAt: row.created_at,
    imageUrl: signed.data?.signedUrl ?? null,
    durationSeconds: row.duration_seconds,
    priceCredits: row.price_credits,
    videoUrl: video?.data?.signedUrl ?? null,
    videoStatus: row.video_status,
  };
}

/** Creates the artwork through the internal routing layer and stores it. */
export const generateLiveCardImage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { prompt: string; requestId: string; aspectRatio?: string; promptLang?: string; sessionId?: string }) => {
    const prompt = String(input?.prompt ?? "").trim();
    if (prompt.length < 3) throw new Error("prompt_too_short");
    const ratio = String(input?.aspectRatio ?? "1:1");
    return {
      prompt: prompt.slice(0, 1000),
      requestId: validateImageRequestId(String(input?.requestId ?? "")),
      aspectRatio: ["1:1", "4:5", "9:16", "16:9"].includes(ratio) ? ratio : "1:1",
      promptLang: String(input?.promptLang ?? "").slice(0, 8),
      sessionId: String(input?.sessionId ?? "").slice(0, 64) || null,
    };
  })
  .handler(async ({ data, context }): Promise<LiveCardResult> => {
    const { createLiveCardImage, LiveCardImageServiceError } = await import(
      "./image-service/service.server"
    );
    const { translatePromptToEnglish } = await import("@/lib/ai/prompt-translate.server");
    const { liveCardsImageBucket } = await import("./env.server");
    const { withImageAttempt, ImageAttemptError } = await import("@/lib/image-attempts.server");
    if (!data.sessionId) return { ok: false, errorCode: "session_required", errorMessage: "No creation session." };
    return withImageAttempt<LiveCardResult>({
      userId: context.userId, product: "live_card", sessionKey: data.sessionId,
      requestId: data.requestId, identity: { prompt: data.prompt, aspectRatio: data.aspectRatio },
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

    // Universal translation layer — the engine only ever receives English.
    const translated = await translatePromptToEnglish(data.prompt, "image");

    let routed;
    try {
      routed = await createLiveCardImage({
        prompt: translated.english,
        aspectRatio: data.aspectRatio,
        userId: context.userId,
        requestId: data.requestId,
        attempt,
      });
    } catch (err) {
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
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    let bucket: string;
    let storagePath: string;
    try {
      ({ bucket, path: storagePath } = await storage.storeLiveSourceImage({
        routing: storageRouting, userId: context.userId, projectId: storage.liveProjectId(data.sessionId),
        legacyBucket: liveCardsImageBucket(), bytes, contentType: routed.contentType, extension: routed.fileExtension,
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
        metadata: { aspect_ratio: data.aspectRatio },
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

    // Every picture of the same creation session stays available side by side
    // until the person picks one, so all variants can be compared. They belong
    // to one project — the cabinet never shows them as separate creations.
    return { ok: true, card: await toAsset(row as Row) };
      },
    });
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

    // The choice is confirmed: every other picture of exactly this project
    // leaves the active workflow. Nothing is destroyed — the variants move to
    // the recycle bin for the configured retention period, so they can never
    // show up as separate items in the personal cabinet.
    if (row) {
      const selectedRow = row as Row;
      const { readRetentionDays } = await import("@/lib/admin/deleted-cards.server");
      const days = await readRetentionDays();
      const now = new Date();
      const retire = context.supabase
        .from("live_greeting_cards")
        .update({
          status: "discarded",
          deleted_at: now.toISOString(),
          purge_after: new Date(now.getTime() + days * 86_400_000).toISOString(),
        })
        .eq("user_id", context.userId)
        .neq("id", selectedRow.id)
        .is("deleted_at", null);
      await (selectedRow.session_id
        ? retire.eq("session_id", selectedRow.session_id)
        : retire.is("session_id", null));
    }

    if (error || !row) {
      return { ok: false, errorCode: "db_failed", errorMessage: error?.message ?? "Could not select the picture." };
    }
    return { ok: true, card: await toAsset(row as Row) };
  });

/**
 * "Generate another": the current source image is not destroyed. Exactly like a
 * rejected greeting card, it is soft-deleted and kept for the configured
 * retention period, visible to administrators in the recycle bin.
 */
export const discardLiveCardImage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { cardId: string }) => {
    const cardId = String(input?.cardId ?? "");
    if (!cardId) throw new Error("card_required");
    return { cardId };
  })
  .handler(async ({ data, context }): Promise<{ ok: boolean }> => {
    const { readRetentionDays } = await import("@/lib/admin/deleted-cards.server");
    const days = await readRetentionDays();
    const now = new Date();
    const purgeAfter = new Date(now.getTime() + days * 86_400_000);

    const { error } = await context.supabase
      .from("live_greeting_cards")
      .update({
        status: "discarded",
        deleted_at: now.toISOString(),
        purge_after: purgeAfter.toISOString(),
      })
      .eq("id", data.cardId)
      .eq("user_id", context.userId)
      .is("deleted_at", null);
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
    const { readRetentionDays } = await import("@/lib/admin/deleted-cards.server");
    const days = await readRetentionDays();
    const now = new Date();
    const { error } = await context.supabase
      .from("live_greeting_cards")
      .update({
        status: "discarded",
        deleted_at: now.toISOString(),
        purge_after: new Date(now.getTime() + days * 86_400_000).toISOString(),
      })
      .eq("user_id", context.userId)
      .eq("session_id", data.sessionId)
      .is("deleted_at", null);
    if (error) throw new Error(error.message);
    return { ok: true };
  });
