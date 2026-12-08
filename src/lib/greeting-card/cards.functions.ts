import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { CardTextDesign, GreetingMode } from "./types";
import { validateImageRequestId } from "@/lib/image-attempt-policy";

export const USER_CARD_BUCKET = "user-greeting-cards";
export const USER_DRAFT_BUCKET = "user-card-drafts";

/** Every column the account UI needs to render and re-edit a card. */
const CARD_COLUMNS =
  "id, status, prompt, keywords, greeting_mode, greeting_text, storage_bucket, storage_path, text_design, created_at, title, language, share_slug, is_shared, final_storage_path, view_count, attempt_session_key";

export type GenerateCardResult =
  | { ok: true; cardId: string; imageUrl: string; storagePath: string }
  | { ok: false; errorCode: string; errorMessage: string };

/**
 * Generates the artwork with the existing image engine, stores it in the
 * user's own private folder and creates the card record straight away, so the
 * person never has to save anything by hand.
 */
export const generateCardImage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: {
      prompt: string;
      requestId: string;
      keywords?: string[];
      greetingText?: string;
      greetingMode?: GreetingMode;
      sessionKey?: string;
      replaceCardId?: string;
    }) => {
      const prompt = String(input?.prompt ?? "").trim();
      if (prompt.length < 3) throw new Error("prompt_too_short");
      return {
        prompt: prompt.slice(0, 1000),
        requestId: validateImageRequestId(String(input?.requestId ?? "")),
        keywords: Array.isArray(input?.keywords)
          ? input.keywords
              .filter((k) => typeof k === "string")
              .slice(0, 30)
              .map((k) => k.slice(0, 60))
          : [],
        greetingText: String(input?.greetingText ?? "").slice(0, 4000),
        greetingMode:
          input?.greetingMode === "keywords" ? ("keywords" as const) : ("manual" as const),
        sessionKey: String(input?.sessionKey ?? "").slice(0, 64),
        replaceCardId: String(input?.replaceCardId ?? "").slice(0, 60),
      };
    },
  )
  .handler(async ({ data, context }): Promise<GenerateCardResult> => {
    const { runModel, ReplicateError, PRIMARY_MODEL, FALLBACK_MODEL } =
      await import("@/lib/replicate/replicate.server");
    const { toEnglishImagePrompt } = await import("./prompt-translate.server");
    const { withImageAttempt, ImageAttemptError } = await import("@/lib/image-attempts.server");
    if (!data.sessionKey) return { ok: false, errorCode: "session_required", errorMessage: "No creation session." };
    return withImageAttempt<GenerateCardResult>({
      userId: context.userId, product: "create_card", sessionKey: data.sessionKey,
      requestId: data.requestId, identity: { prompt: data.prompt },
      replay: async (id) => {
        const { data: existing } = await context.supabase.from("user_greeting_cards")
          .select("id, storage_bucket, storage_path, permanently_deleted_at, deleted_at")
          .eq("id", id).eq("user_id", context.userId).maybeSingle();
        if (!existing?.storage_path || existing.permanently_deleted_at || existing.deleted_at) return { ok: false, errorCode: "stored_result_unavailable", errorMessage: "The stored result is unavailable." };
        const { signedCustomerUrl } = await import("@/lib/storage/customer-files.server");
        return { ok: true, cardId: existing.id, storagePath: existing.storage_path,
          imageUrl: (await signedCustomerUrl(existing.storage_bucket, existing.storage_path, 60 * 60 * 24)) ?? "" };
      },
      run: async (attempt) => {
    // The person writes in their own language; the engine always receives English.
    const enginePrompt = await toEnglishImagePrompt(data.prompt);

    let imageSource: string | null = null;
    let imageBytes: Uint8Array | null = null;
    let imageContentType = "image/webp";
    let imageExtension = "webp";
    let lastError = { code: "generation_failed", message: "Image generation failed." };

    // The administrator decides in the Admin Panel which engine leads and
    // whether a backup may take over after a genuine technical failure.
    const { generatorOrder, withGeneratorSlot } =
      await import("@/lib/admin/generators/runtime.server");
    const MODEL_BY_KEY: Record<string, string> = {
      flux_schnell: PRIMARY_MODEL,
      flux_dev: FALLBACK_MODEL,
      flux_1_1_pro: "black-forest-labs/flux-1.1-pro",
    };
    // GPT Image 1.5 runs through the server-side Replicate adapter.
    const GPT_BY_KEY: Record<string, { quality: "low" | "medium" | "high" }> = {
      gpt_image_15_low: { quality: "low" },
    };
    // Runware engines run through the official Runware API, server-side only.
    const { RUNWARE_CARD_IMAGE_KEYS, isRunwareImageKey: isCatalogRunwareKey } = await import("@/lib/runware/catalog");
    // Models an administrator added and activated for this function. Their
    // own identifier is what the provider receives; routing stays the same.
    const { customGeneratorsFor } = await import("@/lib/admin/generators/runtime.server");
    const ADDED_RUNWARE: Record<string, string> = {};
    for (const added of await customGeneratorsFor("greeting_cards.image")) {
      if (added.provider === "Replicate") MODEL_BY_KEY[added.key] = added.model;
      else if (added.provider === "Runware") ADDED_RUNWARE[added.key] = added.model;
    }
    const isRunwareImageKey = (key: string) => isCatalogRunwareKey(key) || Boolean(ADDED_RUNWARE[key]);
    const order = await generatorOrder("greeting_cards.image", [
      ...Object.keys(MODEL_BY_KEY),
      ...Object.keys(GPT_BY_KEY),
      ...RUNWARE_CARD_IMAGE_KEYS,
      ...Object.keys(ADDED_RUNWARE),
    ]);
    // Only the engines of the saved routing configuration may run. When none
    // is usable the customer receives a normal generation error.
    if (!order.length) {
      return {
        ok: false,
        errorCode: "no_generator",
        errorMessage: "No image generator is configured for greeting cards right now.",
      };
    }
    const chosen = order;
    const genLog = await import("./generation-log.server");
    const requestId = data.requestId;
    let providerAttempt = 0;
    let winningAttempt = 0;
    const failAttempt = (e: { code: string; message: string }, taskUuid?: string | null) =>
      genLog.updateGenerationLog(requestId, providerAttempt, {
        outcome: "failed",
        error_code: e.code.slice(0, 80),
        error_message: e.message.slice(0, 500),
        provider_task_uuid: taskUuid ?? null,
        completed_at: new Date().toISOString(),
      });

    for (const key of chosen) {
      console.log(`[cards.image] routing: order=${chosen.join(",")} trying=${key}`);
      const isKnown = isRunwareImageKey(key) || Boolean(GPT_BY_KEY[key]) || Boolean(MODEL_BY_KEY[key]);
      if (isKnown) {
        providerAttempt += 1;
        await genLog.logGenerationRequest({
          requestId,
          attempt: providerAttempt,
          userId: context.userId,
          sessionKey: data.sessionKey || null,
          generatorKey: key,
          provider: isRunwareImageKey(key) ? "runware" : "replicate",
        });
      }
      if (isRunwareImageKey(key)) {
        try {
          const { runwareRenderImageBytes } = await import("@/lib/runware/runware.server");
          const rendered = await withGeneratorSlot(key, () =>
            attempt.provider(key, (checkpoint) => runwareRenderImageBytes({ generatorKey: key, air: ADDED_RUNWARE[key], prompt: enginePrompt, aspectRatio: "1:1", checkpoint })),
          );
          imageBytes = rendered.bytes;
          imageContentType = rendered.contentType;
          imageExtension = rendered.fileExtension;
          winningAttempt = providerAttempt;
          await genLog.updateGenerationLog(requestId, providerAttempt, {
            outcome: "generated",
            model: rendered.model,
            provider_task_uuid: rendered.taskUUID,
            generated_at: new Date().toISOString(),
          });
          break;
        } catch (caught) {
          const mayFallback = caught instanceof ImageAttemptError && caught.canFallback;
          const err = caught instanceof ImageAttemptError ? caught.original : caught;
          const { RunwareError, isTerminalRunwareCode } = await import(
            "@/lib/runware/runware.server"
          );
          if (err instanceof RunwareError) {
            lastError = { code: err.code, message: err.message };
            await failAttempt(lastError, err.taskUUID);
            if (isTerminalRunwareCode(err.code)) break;
          } else {
            lastError = {
              code: "unknown",
              message: err instanceof Error ? err.message : "Unexpected error.",
            };
            await failAttempt(lastError);
          }
          if (!mayFallback) break;
          continue;
        }
      }
      const gpt = GPT_BY_KEY[key];
      if (gpt) {
        try {
          const { renderGptImage } = await import("@/lib/replicate/gpt-image.server");
          const rendered = await withGeneratorSlot(key, () =>
            attempt.provider(key, (checkpoint) => renderGptImage({ quality: gpt.quality, prompt: enginePrompt, checkpoint })),
          );
          imageBytes = rendered.bytes;
          imageContentType = rendered.contentType;
          imageExtension = rendered.fileExtension;
          winningAttempt = providerAttempt;
          await genLog.updateGenerationLog(requestId, providerAttempt, {
            outcome: "generated",
            model: "openai/gpt-image-1.5",
            generated_at: new Date().toISOString(),
          });
          break;
        } catch (caught) {
          const mayFallback = caught instanceof ImageAttemptError && caught.canFallback;
          const err = caught instanceof ImageAttemptError ? caught.original : caught;
          const { GptImageError, isTerminalGptImageCode } =
            await import("@/lib/replicate/gpt-image.server");
          if (err instanceof GptImageError) {
            lastError = { code: err.code, message: err.message };
            await failAttempt(lastError);
            if (isTerminalGptImageCode(err.code)) break;
          } else {
            lastError = {
              code: "unknown",
              message: err instanceof Error ? err.message : "Unexpected error.",
            };
            await failAttempt(lastError);
          }
          if (!mayFallback) break;
          continue;
        }
      }
      const model = MODEL_BY_KEY[key];
      if (!model) continue;
      try {
        const { imageUrl } = await withGeneratorSlot(key, () => attempt.provider(key, (checkpoint) => runModel(model, enginePrompt, 120_000, checkpoint)));
        imageSource = imageUrl;
        winningAttempt = providerAttempt;
        await genLog.updateGenerationLog(requestId, providerAttempt, {
          outcome: "generated",
          model,
          generated_at: new Date().toISOString(),
        });
        break;
      } catch (caught) {
          const mayFallback = caught instanceof ImageAttemptError && caught.canFallback;
          const err = caught instanceof ImageAttemptError ? caught.original : caught;
        if (err instanceof ReplicateError) {
          lastError = { code: err.code, message: err.message };
          await failAttempt(lastError);
          if (
            err.code === "missing_token" ||
            err.code === "invalid_token" ||
            err.code === "insufficient_credit"
          ) {
            break;
          }
        } else {
          lastError = {
            code: "unknown",
            message: err instanceof Error ? err.message : "Unexpected error.",
          };
          await failAttempt(lastError);
        }
        if (!mayFallback) break;
      }
    }

    // A generated picture that could not be stored is recorded as such.
    const failSave = (code: string, message: string) =>
      winningAttempt
        ? genLog.updateGenerationLog(requestId, winningAttempt, {
            outcome: "save_failed",
            error_code: code,
            error_message: message.slice(0, 500),
            completed_at: new Date().toISOString(),
          })
        : Promise.resolve();

    if (!imageSource && !imageBytes)
      return { ok: false, errorCode: lastError.code, errorMessage: lastError.message };

    let bytes: Uint8Array;
    if (imageBytes) {
      bytes = imageBytes;
    } else {
      const res = await fetch(imageSource!);
      if (!res.ok) {
        await failSave("download_failed", `status ${res.status}`);
        return {
          ok: false,
          errorCode: "download_failed",
          errorMessage: `Could not download the artwork (${res.status}).`,
        };
      }
      bytes = new Uint8Array(await res.arrayBuffer());
    }
    const cardId = attempt.id;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const cf = await import("@/lib/storage/customer-files.server");
    const { pinnedRoutingForNewCard } = await import("./storage-routing.server");
    // Storage is pinned per order: every variant of one paid package uses the
    // provider its first card was given; only a new order reads the setting.
    let routing: "r2" | "legacy";
    try {
      routing = await pinnedRoutingForNewCard(context.userId, data.sessionKey);
      if (routing === "r2") cf.requireR2();
    } catch (e) {
      // The reservation is returned under the existing no-usable-result policy.
      await failSave("storage_failed", e instanceof Error ? e.message : "storage_failed");
      return { ok: false, errorCode: "storage_failed", errorMessage: e instanceof Error ? e.message : "storage_failed" };
    }
    let storageBucket: string = USER_CARD_BUCKET;
    let storagePath = `${context.userId}/${crypto.randomUUID()}.${imageExtension}`;
    if (routing === "r2") {
      try {
        const stored = await cf.storeCustomerFileInR2({ userId: context.userId, product: "create_card", projectId: cardId, stage: "source", fileName: `artwork.${imageExtension}`, bytes, contentType: imageContentType });
        storageBucket = stored.bucket; storagePath = stored.path;
      } catch (e) {
        await failSave("storage_failed", e instanceof Error ? e.message : "storage_failed");
        return { ok: false, errorCode: "storage_failed", errorMessage: e instanceof Error ? e.message : "storage_failed" };
      }
    } else {
      const upload = await supabaseAdmin.storage
        .from(USER_CARD_BUCKET)
        .upload(storagePath, bytes, { contentType: imageContentType, upsert: false });
      if (upload.error) {
        await failSave("storage_failed", upload.error.message);
        return { ok: false, errorCode: "storage_failed", errorMessage: upload.error.message };
      }
    }

    // Written with server rights: storage columns are server-only.
    const { data: row, error } = await supabaseAdmin
      .from("user_greeting_cards")
      .insert({
        id: cardId,
        user_id: context.userId,
        status: "preview",
        prompt: data.prompt,
        keywords: data.keywords,
        greeting_mode: data.greetingMode,
        greeting_text: data.greetingText,
        storage_bucket: storageBucket,
        storage_path: storagePath,
        storage_routing: routing,
        // Every variant of one paid package carries that package's key, so the
        // person can come back and compare all of them.
        attempt_session_key: data.sessionKey || null,
      })

      .select("id")
      .single();
    if (error || !row) {
      // R2 copies stay recorded in storage placements; nothing is deleted there.
      if (storageBucket === USER_CARD_BUCKET) await supabaseAdmin.storage.from(USER_CARD_BUCKET).remove([storagePath]);
      await failSave("db_failed", error?.message ?? "db_failed");
      return {
        ok: false,
        errorCode: "db_failed",
        errorMessage: error?.message ?? "Could not save the card.",
      };
    }

    await attempt.consume();
    const savedAt = new Date().toISOString();
    await genLog.updateGenerationLog(requestId, winningAttempt, {
      outcome: "saved",
      card_id: row.id,
      storage_bucket: storageBucket,
      storage_path: storagePath,
      saved_at: savedAt,
      completed_at: savedAt,
    });

    const signed = { data: { signedUrl: await cf.signedCustomerUrl(storageBucket, storagePath, 60 * 60 * 24) } };

    // The previous version leaves the account only now, once the new one is
    // safely stored, so a failed attempt never loses the current card.
    // A variant of the same paid package is never archived: the person paid to
    // compare all of them. Only a card from another order steps aside.
    if (data.replaceCardId && data.replaceCardId !== row.id) {
      const { data: previous } = await context.supabase
        .from("user_greeting_cards")
        .select("attempt_session_key")
        .eq("id", data.replaceCardId)
        .eq("user_id", context.userId)
        .maybeSingle();
      const sameOrder =
        Boolean(data.sessionKey) && previous?.attempt_session_key === data.sessionKey;
      if (!sameOrder) {
        const { moveCardToDrafts } = await import("./reject.server");
        try {
          await moveCardToDrafts(
            data.replaceCardId,
            context.userId,
            (context.claims as { email?: string } | null)?.email ?? null,
          );
        } catch {
          // The new card is already in place; the old one stays untouched.
        }
      }
    }


    return {
      ok: true,
      cardId: row.id,
      storagePath,
      imageUrl: signed.data?.signedUrl ?? "",
    };
      },
    });
  });

/**
 * The person downloaded or sent the finished card: the order is complete. The
 * card leaves the workflow and the personal account for good, while the public
 * link the recipient received keeps working.
 */
export const markCardDelivered = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { cardId: string; channel?: string; sessionKey?: string }) => {
    if (!input?.cardId) throw new Error("cardId is required");
    return {
      cardId: String(input.cardId).slice(0, 60),
      channel: String(input?.channel ?? "").slice(0, 40) || null,
      sessionKey: String(input?.sessionKey ?? "").slice(0, 64),
    };
  })
  .handler(async ({ data, context }) => {
    const { completeCardOrder } = await import("./order-completion.server");
    return completeCardOrder({ cardId: data.cardId, userId: context.userId, sessionKey: data.sessionKey || undefined, channel: data.channel || "download" });
  });

/**
 * Saves (or re-saves) the whole editable project of one card: greeting, all
 * design settings, title, language and the rendered final picture. Always an
 * update of the same record, so repeated clicks can never create duplicates.
 */
export const saveCardProject = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: {
      cardId: string;
      title?: string;
      language?: string;
      greetingText: string;
      greetingMode: GreetingMode;
      keywords: string[];
      prompt: string;
      textDesign: CardTextDesign;
      finalStoragePath?: string | null;
      enableShare?: boolean;
    }) => {
      if (!input?.cardId) throw new Error("cardId is required");
      return {
        cardId: input.cardId,
        title: String(input.title ?? "").slice(0, 160),
        language: String(input.language ?? "en").slice(0, 5),
        greetingText: String(input.greetingText ?? "").slice(0, 4000),
        greetingMode:
          input.greetingMode === "keywords" ? ("keywords" as const) : ("manual" as const),
        keywords: Array.isArray(input.keywords) ? input.keywords.slice(0, 30) : [],
        prompt: String(input.prompt ?? "").slice(0, 1000),
        textDesign: input.textDesign,
        finalStoragePath: input.finalStoragePath
          ? String(input.finalStoragePath).slice(0, 400)
          : null,
        enableShare: input.enableShare !== false,
      };
    },
  )
  .handler(async ({ data, context }) => {
    const { data: existing, error: readError } = await context.supabase
      .from("user_greeting_cards")
      .select("id, share_slug, final_storage_path, attempt_session_key, delivered_at, permanently_deleted_at")
      .eq("id", data.cardId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (readError) throw new Error(readError.message);
    if (!existing || existing.delivered_at || existing.permanently_deleted_at) throw new Error("card_not_found");
    if (existing.attempt_session_key) {
      const { data: session } = await context.supabase.from("user_card_attempt_sessions").select("closed_at").eq("user_id", context.userId).eq("session_key", existing.attempt_session_key).maybeSingle();
      if (session?.closed_at) throw new Error("order_already_completed");
    }

    // Create Card shares the image file itself: no new links are created.
    // Links made before this change keep working until the card is deleted.
    const shareSlug = existing.share_slug ?? null;

    const { error } = await context.supabase
      .from("user_greeting_cards")
      .update({
        title: data.title || null,
        language: data.language,
        greeting_text: data.greetingText,
        greeting_mode: data.greetingMode,
        keywords: data.keywords,
        prompt: data.prompt,
        text_design: JSON.parse(JSON.stringify(data.textDesign)),
        status: "saved",
        // final_storage_bucket/path are written only by storeFinalCardImage.
      })
      .eq("id", data.cardId)
      .eq("user_id", context.userId);
    if (error) throw new Error(error.message);

    return { ok: true as const, cardId: data.cardId, shareSlug };
  });

/**
 * First successful share of the image file completes the order and starts the
 * original order-wide keep period once, like the first download.
 */
export const startCardShareRetention = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { cardId: string }) => {
    if (!input?.cardId) throw new Error("cardId is required");
    return { cardId: String(input.cardId).slice(0, 60) };
  })
  .handler(async ({ data, context }) => {
    // A successful image-file share is the one delivery of this order, just
    // like Download. The exact shared final and original time are preserved.
    const { completeCardOrder } = await import("./order-completion.server");
    return completeCardOrder({ cardId: data.cardId, userId: context.userId, channel: "share" });
  });

/** Records a share, view or download for future history and statistics. */
export const logCardEvent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { cardId: string; eventType: string; channel?: string }) => ({
    cardId: String(input?.cardId ?? ""),
    eventType: String(input?.eventType ?? "").slice(0, 40) || "unknown",
    channel: input?.channel ? String(input.channel).slice(0, 40) : null,
  }))
  .handler(async ({ data, context }) => {
    if (!data.cardId) return { ok: false as const };
    await context.supabase.from("user_card_events").insert({
      card_id: data.cardId,
      owner_user_id: context.userId,
      event_type: data.eventType,
      channel: data.channel,
    });
    return { ok: true as const };
  });

/** Loads one of the person's own cards for re-editing. */
export const getOwnCard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { cardId: string }) => ({ cardId: String(input?.cardId ?? "") }))
  .handler(async ({ data, context }): Promise<OwnCardRow | null> => {
    if (!data.cardId) return null;
    const { data: row, error } = await context.supabase
      .from("user_greeting_cards")
      .select(CARD_COLUMNS)
      .eq("id", data.cardId)
      .eq("user_id", context.userId)
      .is("deleted_at", null)
      .is("delivered_at", null)
      .is("permanently_deleted_at", null)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) return null;
    if (row.attempt_session_key) {
      const { data: session } = await context.supabase.from("user_card_attempt_sessions").select("closed_at").eq("user_id", context.userId).eq("session_key", row.attempt_session_key).maybeSingle();
      if (session?.closed_at) return null;
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const signed = { data: { signedUrl: await (await import("./storage-routing.server")).signCardFile(row.storage_bucket, row.storage_path, context.userId, 60 * 60 * 12) } };
    return {
      ...row,
      keywords: row.keywords ?? [],
      text_design: (row.text_design ?? {}) as OwnCardRow["text_design"],
      image_url: signed.data?.signedUrl ?? null,
    } as OwnCardRow;
  });

/** Public read of a shared card by its link code. No sign-in required. */
export const getSharedCard = createServerFn({ method: "POST" })
  .inputValidator((input: { slug: string }) => ({ slug: String(input?.slug ?? "").slice(0, 40) }))
  .handler(async ({ data }) => {
    if (!data.slug) return null;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row } = await supabaseAdmin
      .from("user_greeting_cards")
      .select(
        "id, user_id, title, greeting_text, text_design, language, storage_bucket, storage_path, final_storage_bucket, final_storage_path, view_count",
      )
      .eq("share_slug", data.slug)
      .eq("is_shared", true)
      .is("deleted_at", null)
      .maybeSingle();
    if (!row) return null;

    const bucket = row.final_storage_path
      ? (row.final_storage_bucket ?? USER_CARD_BUCKET)
      : row.storage_bucket;
    const path = row.final_storage_path ?? row.storage_path;
    const signed = { data: { signedUrl: await (await import("./storage-routing.server")).signCardFile(bucket, path, row.user_id, 60 * 60 * 24) } };

    await supabaseAdmin
      .from("user_greeting_cards")
      .update({ view_count: (row.view_count ?? 0) + 1, last_viewed_at: new Date().toISOString() })
      .eq("id", row.id);

    return {
      id: row.id,
      title: row.title,
      greetingText: row.greeting_text ?? "",
      textDesign: (row.text_design ?? {}) as OwnCardRow["text_design"],
      language: row.language,
      /** Already-composed picture when available, otherwise the raw artwork. */
      isComposed: Boolean(row.final_storage_path),
      imageUrl: signed.data?.signedUrl ?? null,
    };
  });

/** Writes the greeting, styling and final status onto an existing card. */
export const saveCardDetails = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: {
      cardId: string;
      greetingText: string;
      greetingMode: GreetingMode;
      keywords: string[];
      prompt: string;
      textDesign: CardTextDesign;
      finalize?: boolean;
    }) => {
      if (!input?.cardId) throw new Error("cardId is required");
      return {
        cardId: input.cardId,
        greetingText: String(input.greetingText ?? "").slice(0, 4000),
        greetingMode:
          input.greetingMode === "keywords" ? ("keywords" as const) : ("manual" as const),
        keywords: Array.isArray(input.keywords) ? input.keywords.slice(0, 30) : [],
        prompt: String(input.prompt ?? "").slice(0, 1000),
        textDesign: input.textDesign,
        finalize: input.finalize !== false,
      };
    },
  )
  .handler(async ({ data, context }) => {
    const { data: card } = await context.supabase.from("user_greeting_cards").select("id, attempt_session_key, delivered_at, permanently_deleted_at").eq("id", data.cardId).eq("user_id", context.userId).is("deleted_at", null).maybeSingle();
    if (!card || card.delivered_at || card.permanently_deleted_at) throw new Error("card_not_found");
    if (card.attempt_session_key) {
      const { data: session } = await context.supabase.from("user_card_attempt_sessions").select("closed_at").eq("user_id", context.userId).eq("session_key", card.attempt_session_key).maybeSingle();
      if (session?.closed_at) throw new Error("order_already_completed");
    }
    const { error } = await context.supabase
      .from("user_greeting_cards")
      .update({
        greeting_text: data.greetingText,
        greeting_mode: data.greetingMode,
        keywords: data.keywords,
        prompt: data.prompt,
        text_design: JSON.parse(JSON.stringify(data.textDesign)),
        // A background draft save never changes the card's status.
        ...(data.finalize ? { status: "saved" } : {}),
      })
      .eq("id", data.cardId)
      .eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

/**
 * The person rejected the card: it leaves their account for good and is moved
 * into the administrator-only "User Drafts" area, in its own storage folder.
 */
export const rejectCard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { cardId: string }) => {
    if (!input?.cardId) throw new Error("cardId is required");
    return { cardId: input.cardId };
  })
  .handler(async ({ data, context }) => {
    const { data: card, error } = await context.supabase
      .from("user_greeting_cards")
      .select("id, user_id, prompt, keywords, greeting_text, storage_bucket, storage_path")
      .eq("id", data.cardId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!card) return { ok: true as const };

    const { moveCardToDrafts } = await import("./reject.server");
    await moveCardToDrafts(card.id, context.userId, (context.claims as { email?: string } | null)?.email ?? null);

    return { ok: true as const };
  });

/** Deletes one of the person's own saved cards, image included. */
export const deleteOwnCard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { cardId: string }) => {
    if (!input?.cardId) throw new Error("cardId is required");
    return { cardId: input.cardId };
  })
  .handler(async ({ data, context }) => {
    const { data: card } = await context.supabase
      .from("user_greeting_cards")
      .select("id, storage_path, purge_after, retention_started_at, attempt_session_key")
      .eq("id", data.cardId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (!card) return { ok: true as const };

    // Deleting moves the card into the recycle bin for the Create Card
    // retention period (recoverable until then). A countdown that already
    // started (download, or a recovered card) is kept, never restarted.
    const { getAdmin, readCardRetentionHours } = await import("@/lib/admin/deleted-cards.server");
    const { startDeletedRetention } = await import("./retention");
    const now = new Date();
    const window = startDeletedRetention(card, now, await readCardRetentionHours("deleted"));
    const admin = await getAdmin();

    // Deleting the selected variant must not leave an open order pointing at
    // a missing image. Select another surviving variant, or clear the choice.
    if (card.attempt_session_key) {
      const { data: session } = await admin.from("user_card_attempt_sessions").select("id, card_id, closed_at").eq("user_id", context.userId).eq("session_key", card.attempt_session_key).maybeSingle();
      if (session && !session.closed_at && session.card_id === card.id) {
        const { data: alternatives } = await admin.from("user_greeting_cards").select("id").eq("user_id", context.userId).eq("attempt_session_key", card.attempt_session_key).neq("id", card.id).is("deleted_at", null).is("delivered_at", null).is("permanently_deleted_at", null).order("created_at", { ascending: false }).limit(1);
        const { data: changed, error: selectError } = await admin.from("user_card_attempt_sessions").update({ card_id: alternatives?.[0]?.id ?? null, selected_at_ms: Date.now(), updated_at: now.toISOString() }).eq("id", session.id).is("closed_at", null).eq("card_id", card.id).select("id");
        if (selectError) throw new Error(selectError.message);
        if (!changed?.length) throw new Error("active_variant_changed_retry");
      }
    }

    const { error } = await admin
      .from("user_greeting_cards")
      .update({
        deleted_at: now.toISOString(),
        ...window,
        deleted_by: context.userId,
        is_shared: false,
      })
      .eq("id", card.id)
      .eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

export type OwnCardRow = {
  id: string;
  status: string;
  prompt: string;
  keywords: string[];
  greeting_mode: string;
  greeting_text: string;
  storage_bucket: string;
  storage_path: string;
  text_design: Record<string, number | string | boolean | null>;
  created_at: string;
  title: string | null;
  language: string;
  share_slug: string | null;
  is_shared: boolean;
  final_storage_path: string | null;
  view_count: number;
  attempt_session_key: string | null;
  image_url: string | null;
};

/** Lists the person's own cards with fresh signed image links. */
export const listOwnCards = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { status?: string } | undefined) => ({ status: input?.status }))
  .handler(async ({ data, context }): Promise<OwnCardRow[]> => {
    const { data: allRows, error } = await context.supabase
      .from("user_greeting_cards")
      .select(CARD_COLUMNS)
      .eq("user_id", context.userId)
      .is("deleted_at", null)
      .is("delivered_at", null)
      .is("permanently_deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(1000);
    if (error) throw new Error(error.message);
    const { data: sessions, error: sessionError } = await context.supabase
      .from("user_card_attempt_sessions")
      .select("session_key, card_id, closed_at")
      .eq("user_id", context.userId);
    if (sessionError) throw new Error(sessionError.message);
    const sessionByKey = new Map((sessions ?? []).map((s) => [s.session_key, s]));

    // One open order appears once, at its durably selected variant. Completed
    // orders and their unselected variants never re-enter customer editing.
    const groups = new Map<string, typeof allRows>();
    const singles: NonNullable<typeof allRows> = [];
    for (const row of allRows ?? []) {
      const key = row.attempt_session_key;
      const session = key ? sessionByKey.get(key) : undefined;
      if (!key || session?.closed_at) {
        if (!key) singles.push(row);
        continue;
      }
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    const grouped = [...groups.entries()].map(([key, rows]) => {
      const selectedId = sessionByKey.get(key)?.card_id;
      return rows?.find((r) => r.id === selectedId) ?? rows?.[0];
    }).filter((r): r is NonNullable<typeof r> => Boolean(r));
    const rows = [...singles, ...grouped]
      .filter((r) => !data.status || r.status === data.status)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));



    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    return Promise.all(
      (rows ?? []).map(async (r) => {
        const signed = { data: { signedUrl: await (await import("./storage-routing.server")).signCardFile(r.storage_bucket, r.storage_path, context.userId, 60 * 60 * 12) } };
        return {
          ...r,
          keywords: r.keywords ?? [],
          text_design: (r.text_design ?? {}) as OwnCardRow["text_design"],
          image_url: signed.data?.signedUrl ?? null,
        } satisfies OwnCardRow;
      }),
    );
  });

/** Why a greeting could not be written; the screen turns each into its own message. */
export type GreetingComposeError =
  | "no_keywords"
  | "not_configured"
  | "model_unavailable"
  | "rate_limited"
  | "credits"
  | "rejected"
  | "provider_error"
  | "network"
  | "empty_result";

/** Writes a greeting from the person's keywords. Always editable afterwards. */
export const composeGreetingFromKeywords = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { keywords: string[]; language: string; occasion?: string; product?: string; orderRef?: string }) => {
    let budget = 600;
    const keywords: string[] = [];
    for (const raw of Array.isArray(input?.keywords) ? input.keywords : []) {
      if (typeof raw !== "string" || keywords.length >= 20 || budget <= 0) continue;
      const k = raw.trim().slice(0, Math.min(200, budget));
      if (!k) continue;
      budget -= k.length;
      keywords.push(k);
    }
    return {
      keywords,
      language: String(input?.language ?? "en").slice(0, 5),
      occasion: String(input?.occasion ?? "").slice(0, 120),
      product: input?.product === "live_cards" ? "live_cards" : "create_card",
      orderRef: /^[0-9a-f-]{36}$/i.test(String(input?.orderRef ?? "")) ? String(input.orderRef) : null,
    };
  })
  .handler(async ({ data, context }): Promise<{ ok: boolean; text: string; errorMessage?: GreetingComposeError }> => {
    // Diagnostics name the stage and category only; keywords and the greeting are never logged.
    const started = Date.now();
    const log = (stage: string, extra: Record<string, unknown> = {}) =>
      console.info(
        `[greeting-compose] ${JSON.stringify({ stage, product: data.product, order: data.orderRef, user: context.userId, keywords: data.keywords.length, language: data.language, ms: Date.now() - started, ...extra })}`,
      );
    const fail = (errorMessage: GreetingComposeError, extra: Record<string, unknown> = {}) => {
      log("failed", { category: errorMessage, ...extra });
      return { ok: false, text: "", errorMessage };
    };
    log("received");
    if (data.keywords.length === 0) return fail("no_keywords", { providerCalled: false });
    const apiKey = process.env.LOVABLE_API_KEY;
    if (!apiKey) return fail("not_configured", { providerCalled: false });

    const languageNames: Record<string, string> = {
      en: "English",
      ru: "Russian",
      de: "German",
      uk: "Ukrainian",
      fr: "French",
      pl: "Polish",
    };

    const model = "google/gemini-2.5-flash";
    log("provider_call", { model });
    let res: Response;
    try {
      res = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          messages: [
            {
              role: "system",
              content:
                "You write warm, elegant greeting-card wishes for Project Joy. Return only the greeting itself: 2 to 5 short lines, no quotes, no explanations, no hashtags, no mention of tools or technology.",
            },
            {
              role: "user",
              content: `Write a greeting in ${languageNames[data.language] ?? "English"} based on these keywords: ${data.keywords.join(", ")}.${
                data.occasion ? ` Occasion: ${data.occasion}.` : ""
              }`,
            },
          ],
        }),
      });
    } catch (e) {
      return fail("network", { providerCalled: true, responseReceived: false, reason: e instanceof Error ? e.name : "unknown" });
    }

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      const modelProblem = /model/i.test(body) && /(not[ _]found|unknown|unsupported|unavailable|retired|deprecated|does not exist|invalid)/i.test(body);
      const category: GreetingComposeError =
        res.status === 429 ? "rate_limited"
        : res.status === 402 ? "credits"
        : modelProblem || res.status === 404 || res.status === 410 ? "model_unavailable"
        : res.status >= 500 ? "provider_error"
        : "rejected";
      return fail(category, { providerCalled: true, responseReceived: true, model, status: res.status, detail: body.slice(0, 300) });
    }
    let text = "";
    try {
      const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      text = json.choices?.[0]?.message?.content?.trim() ?? "";
    } catch {
      return fail("provider_error", { providerCalled: true, responseReceived: true, status: res.status, reason: "unreadable_response" });
    }
    if (!text) return fail("empty_result", { providerCalled: true, responseReceived: true, status: res.status });
    log("completed", { providerCalled: true, responseReceived: true, status: res.status, length: text.length });
    return { ok: true, text };
  });

export type CardVariantRow = {
  id: string;
  created_at: string;
  image_url: string | null;
};

/**
 * All picture variants that belong to one paid attempt package. The person paid
 * to compare them, so every successful generation stays selectable until the
 * card order is finished.
 */
export const listCardVariants = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { sessionKey: string }) => ({
    sessionKey: String(input?.sessionKey ?? "").slice(0, 64),
  }))
  .handler(async ({ data, context }): Promise<CardVariantRow[]> => {
    if (!data.sessionKey) return [];
    const { data: session } = await context.supabase.from("user_card_attempt_sessions").select("closed_at").eq("user_id", context.userId).eq("session_key", data.sessionKey).maybeSingle();
    if (session?.closed_at) return [];
    const { data: rows, error } = await context.supabase
      .from("user_greeting_cards")
      .select("id, created_at, storage_bucket, storage_path")
      .eq("user_id", context.userId)
      .eq("attempt_session_key", data.sessionKey)
      .is("deleted_at", null)
      .is("delivered_at", null)
      .is("permanently_deleted_at", null)
      .order("created_at", { ascending: true });
    if (error) throw new Error(error.message);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    return Promise.all(
      (rows ?? []).map(async (r) => {
        const signed = { data: { signedUrl: await (await import("./storage-routing.server")).signCardFile(r.storage_bucket, r.storage_path, context.userId, 60 * 60 * 12) } };
        return {
          id: r.id,
          created_at: r.created_at,
          image_url: signed.data?.signedUrl ?? null,
        } satisfies CardVariantRow;
      }),
    );
  });

/**
 * Stores the composed final card (artwork + greeting) at the provider the
 * card is pinned to and records both its provider and path on the card.
 * R2 cards get a new completed/ object per save (never overwritten); legacy
 * cards keep their single overwritten object in the legacy bucket.
 */
export const storeFinalCardImage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { cardId: string; pngBase64: string }) => {
    const cardId = String(input?.cardId ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(cardId)) throw new Error("cardId is required");
    const pngBase64 = String(input?.pngBase64 ?? "");
    if (!pngBase64 || pngBase64.length > 20_000_000) throw new Error("invalid_image");
    return { cardId, pngBase64 };
  })
  .handler(async ({ data, context }): Promise<{ ok: true; bucket: string; path: string } | { ok: false; errorCode: string }> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: card } = await supabaseAdmin
      .from("user_greeting_cards")
      .select("id, user_id, storage_bucket, storage_routing, attempt_session_key, delivered_at, permanently_deleted_at")
      .eq("id", data.cardId)
      .eq("user_id", context.userId)
      .is("deleted_at", null)
      .maybeSingle();
    if (!card || card.delivered_at || card.permanently_deleted_at) return { ok: false, errorCode: "card_not_found" };
    if (card.attempt_session_key) {
      const { data: session } = await supabaseAdmin.from("user_card_attempt_sessions").select("closed_at").eq("user_id", context.userId).eq("session_key", card.attempt_session_key).maybeSingle();
      if (session?.closed_at) return { ok: false, errorCode: "order_already_completed" };
    }
    const bytes = Uint8Array.from(Buffer.from(data.pngBase64, "base64"));
    const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (bytes.byteLength < 16 || PNG.some((b, i) => bytes[i] !== b)) return { ok: false, errorCode: "invalid_image" };
    const { routingOfCard } = await import("./storage-routing.server");
    const cf = await import("@/lib/storage/customer-files.server");
    let stored: { bucket: string; path: string };
    if (routingOfCard(card) === "r2") {
      try {
        cf.requireR2();
        stored = await cf.storeCustomerFileInR2({ userId: context.userId, product: "create_card", projectId: card.id, stage: "completed", fileName: "final.png", bytes, contentType: "image/png" });
      } catch {
        return { ok: false, errorCode: "storage_failed" };
      }
    } else {
      const path = `${context.userId}/final/${card.id}.png`;
      const up = await supabaseAdmin.storage.from(USER_CARD_BUCKET).upload(path, bytes, { contentType: "image/png", upsert: true });
      if (up.error) return { ok: false, errorCode: "storage_failed" };
      stored = { bucket: USER_CARD_BUCKET, path };
    }
    const { error } = await supabaseAdmin
      .from("user_greeting_cards")
      .update({ final_storage_bucket: stored.bucket, final_storage_path: stored.path })
      .eq("id", card.id)
      .eq("user_id", context.userId);
    if (error) return { ok: false, errorCode: "db_failed" };
    return { ok: true, ...stored };
  });

export type RecoveredCardRow = {
  id: string;
  title: string | null;
  greeting_text: string;
  text_design: Record<string, number | string | boolean | null>;
  purge_after: string | null;
  /** Ready picture with greeting when stored, otherwise null. */
  final_url: string | null;
  media_type: "image/png" | "video/mp4";
  final_sha256: string | null;
  final_size_bytes: number | null;
  /** Artwork used to compose the picture when no final file is stored. */
  image_url: string | null;
};

/**
 * Downloaded cards that staff recovered for the owner. They can be
 * downloaded again for free until the original deadline; nothing restarts it.
 */
export const listRecoveredCards = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<RecoveredCardRow[]> => {
    const { data: rows, error } = await context.supabase
      .from("user_greeting_cards")
      .select("id, title, greeting_text, text_design, purge_after, storage_bucket, storage_path, final_storage_bucket, final_storage_path, delivered_final_storage_bucket, delivered_final_storage_path, delivered_media_type")
      .eq("user_id", context.userId)
      .is("deleted_at", null)
      .is("permanently_deleted_at", null)
      .not("delivered_at", "is", null)
      .not("delivered_final_storage_path", "is", null)
      .not("recovered_at", "is", null)
      .gt("purge_after", new Date().toISOString())
      .order("purge_after", { ascending: true })
      .limit(50);
    if (error) throw new Error(error.message);
    const { signCardFile } = await import("./storage-routing.server");
    return Promise.all(
      (rows ?? []).map(async (r) => {
        const mp4 = r.delivered_media_type === "video/mp4" ? await context.supabase.from("create_card_mp4_jobs").select("sha256,size_bytes").eq("owner_user_id", context.userId).eq("card_id", r.id).eq("output_key", r.delivered_final_storage_path ?? "").eq("status", "delivered").is("files_deleted_at", null).maybeSingle() : { data: null, error: null };
        if (mp4.error) throw new Error("card_delivery_unavailable");
        return {
        id: r.id,
        title: r.title,
        greeting_text: r.greeting_text ?? "",
        text_design: (r.text_design ?? {}) as RecoveredCardRow["text_design"],
        purge_after: r.purge_after,
        final_url: r.delivered_final_storage_path ? await signCardFile(r.delivered_final_storage_bucket ?? USER_CARD_BUCKET, r.delivered_final_storage_path, context.userId, 3600) : null,
        image_url: null,
        media_type: r.delivered_media_type === "video/mp4" ? "video/mp4" as const : "image/png" as const,
        final_sha256: mp4.data?.sha256 ?? null,
        final_size_bytes: mp4.data?.size_bytes ?? null,
      }; }),
    );
  });

/**
 * Saves which generated variant of this order the person has chosen. Fenced
 * by the client's selection time, so a delayed, older request can never
 * replace a newer choice. Choosing never generates or charges anything.
 */
export const selectCardVariant = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { sessionKey: string; cardId: string; selectedAtMs: number }) => ({
    sessionKey: String(input?.sessionKey ?? "").slice(0, 64),
    cardId: String(input?.cardId ?? "").slice(0, 60),
    selectedAtMs: Math.floor(Number(input?.selectedAtMs) || 0),
  }))
  .handler(async ({ data, context }) => {
    if (!data.sessionKey || !data.cardId || data.selectedAtMs <= 0) return { ok: false as const };
    const { data: card } = await context.supabase
      .from("user_greeting_cards")
      .select("id")
      .eq("id", data.cardId)
      .eq("user_id", context.userId)
      .eq("attempt_session_key", data.sessionKey)
      .is("deleted_at", null)
      .is("delivered_at", null)
      .is("permanently_deleted_at", null)
      .maybeSingle();
    if (!card) return { ok: false as const };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: updated } = await supabaseAdmin
      .from("user_card_attempt_sessions")
      .update({ card_id: data.cardId, selected_at_ms: data.selectedAtMs })
      .eq("user_id", context.userId)
      .eq("session_key", data.sessionKey)
      .is("closed_at", null)
      .or(`selected_at_ms.is.null,selected_at_ms.lt.${data.selectedAtMs}`)
      .select("id");
    return { ok: (updated ?? []).length > 0 };
  });
