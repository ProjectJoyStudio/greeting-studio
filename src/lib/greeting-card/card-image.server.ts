// Server-only: creates one Create Card picture for one reserved paid attempt.
// The same code runs for the customer's own request and, when every permitted
// generator was busy, later from the shared generation queue.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { isQueueSignal } from "@/lib/admin/generators/failover";
import type { JobOutcome, JobView } from "@/lib/generation-queue/queue.server";
import type { GenerateCardResult } from "./cards.functions";
import { USER_CARD_BUCKET } from "./buckets";
import type { GreetingMode } from "./types";

export interface CardImageInput {
  prompt: string;
  requestId: string;
  keywords: string[];
  greetingText: string;
  greetingMode: GreetingMode;
  sessionKey: string;
  replaceCardId: string;
  email: string | null;
  photoIds?: string[];
  language?: string;
}

export async function runCardImage(data: CardImageInput, userId: string): Promise<GenerateCardResult> {
  // Every query below names the owner explicitly, so server rights never widen access.
  const context = { userId, supabase: supabaseAdmin, email: data.email };

    const { runModel, ReplicateError, PRIMARY_MODEL, FALLBACK_MODEL } =
      await import("@/lib/replicate/replicate.server");
    const { prepareCreateCardImagePrompt } = await import("@/lib/ai/prompt-translate.server");
    const { withImageAttempt, ImageAttemptError } = await import("@/lib/image-attempts.server");
    return withImageAttempt<GenerateCardResult>({
      userId: context.userId, product: "create_card", sessionKey: data.sessionKey,
      requestId: data.requestId, identity: data.photoIds?.length ? { prompt: data.prompt, photoIds: data.photoIds } : { prompt: data.prompt },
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
    // The person writes in their own language and keeps seeing their own
    // words; the engine receives one prepared English prompt, made once per attempt.
    const { cardReferences, cardPhotoPolicy, acceptsCardPhotos } = await import("./photos.server");
    let references: { urls: string[]; faces: number };
    try { references = await cardReferences(context.userId, data.sessionKey, data.photoIds ?? []); }
    catch (e) {
      const message=e instanceof Error ? e.message : '';
      const code=message.includes('photo_limits') ? 'photo_limits' : message.includes('photo_no_faces') ? 'photo_no_faces' : 'photo_count_unverified';
      return {ok:false,errorCode:code,errorMessage:'Photo validation could not complete.'};
    }
    const { requestedCardRatio, cardPromptSettings, cardModelPromptLimit, cardModelSupportsRatio, cardTextImageProfile } = await import('./prompt');
    const { readGeneratorSettings } = await import('@/lib/admin/generators/settings.server');
    let promptSettings: ReturnType<typeof cardPromptSettings>;
    let aspectRatio: ReturnType<typeof requestedCardRatio>;
    try { promptSettings = cardPromptSettings((await readGeneratorSettings()).createCardPrompt); aspectRatio = requestedCardRatio(data.prompt); }
    catch (error) { return { ok:false, errorCode: error instanceof Error && error.message === 'card_format_unsupported' ? error.message : 'card_prompt_settings_unavailable', errorMessage:'Description settings or requested format could not be used.' }; }
    const photoPolicy = await cardPhotoPolicy();
    const { cardReferenceProfile, cardReferenceInput } = await import('./photo-reference');
    const { readCatalogModel } = await import('@/lib/admin/generators/catalog.server');
    const referenceProfiles = new Map<string,NonNullable<ReturnType<typeof cardReferenceProfile>>>();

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
    const { RUNWARE_CARD_IMAGE_KEYS, RUNWARE_IMAGE_MODELS, isRunwareImageKey: isCatalogRunwareKey } = await import("@/lib/runware/catalog");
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
    const chosen: string[] = [];
    const modelLimits = new Map<string, number>();
    const textImageProfiles = new Map<string, NonNullable<ReturnType<typeof cardTextImageProfile>>>();
    let formatBlocked = false;
    const photoEligible: string[] = [];
    for (const key of order) {
      const policy = photoPolicy.find(m => m.key === key);
      if (!policy || !acceptsCardPhotos(policy,references.urls.length,references.faces)) continue;
      photoEligible.push(key);
      const modelId = isRunwareImageKey(key) ? ADDED_RUNWARE[key] ?? RUNWARE_IMAGE_MODELS[key]?.air : GPT_BY_KEY[key] ? 'openai/gpt-image-1.5' : MODEL_BY_KEY[key];
      const catalog = modelId ? await readCatalogModel(isRunwareImageKey(key) ? 'Runware' : 'Replicate', modelId) : null;
      const promptLimit = cardModelPromptLimit(catalog);
      if (promptLimit !== null) modelLimits.set(key, promptLimit);
      const ratioSupport = cardModelSupportsRatio(catalog, aspectRatio);
      const knownFlux = ['flux_schnell','flux_dev','flux_1_1_pro'].includes(key);
      const gptShape = Boolean(GPT_BY_KEY[key]) && ['1:1','2:3','3:2'].includes(aspectRatio);
      if (ratioSupport === false || (Boolean(GPT_BY_KEY[key]) && !gptShape) || (isRunwareImageKey(key) && aspectRatio === '5:4') || (!isRunwareImageKey(key) && !knownFlux && !GPT_BY_KEY[key] && ratioSupport === null && aspectRatio !== '1:1')) { formatBlocked = true; continue; }
      if (!references.urls.length && !isRunwareImageKey(key) && !GPT_BY_KEY[key] && !knownFlux && catalog) {
        const profile = cardTextImageProfile(catalog,aspectRatio);
        if (profile) textImageProfiles.set(key,profile);
        else if (aspectRatio !== '1:1') { formatBlocked = true; continue; }
      }
      if (references.urls.length && !isRunwareImageKey(key)) {
        const model=GPT_BY_KEY[key] ? 'openai/gpt-image-1.5' : MODEL_BY_KEY[key];
        if(!model) continue;
        const profile=cardReferenceProfile(catalog, aspectRatio);
        if(!profile) { formatBlocked = true; continue; }
        if(references.urls.length>profile.max || references.urls.length<profile.min) continue;
        referenceProfiles.set(key,profile);
      }
      chosen.push(key);
    }
    if (!chosen.length) return { ok: false, errorCode: formatBlocked && photoEligible.length ? 'card_format_unsupported' : "photo_model_unavailable", errorMessage: "No configured model supports the requested format and photographs." };
    let enginePrompt: string;
    try {
      enginePrompt = await prepareCreateCardImagePrompt(data.prompt, promptSettings, { photoCount: references.urls.length, detectedFaces: references.faces, aspectRatio, editorText: true }, {
        preparedPrompt: async () => {
          const read = await context.supabase.from('image_attempt_reservations').select('prepared_prompt').eq('id', attempt.id).eq('user_id', context.userId).single();
          if (read.error) throw new Error('prepared_prompt_read_failed');
          return read.data.prepared_prompt;
        },
        keepPreparedPrompt: async (english) => {
          await attempt.keepPreparedPrompt(english);
          const read = await context.supabase.from('image_attempt_reservations').select('prepared_prompt').eq('id', attempt.id).eq('user_id', context.userId).single();
          if (read.error || read.data.prepared_prompt !== english) throw new Error('prepared_prompt_not_kept');
        },
      });
    } catch (error) {
      if (isQueueSignal(error)) throw error;
      const code = error instanceof Error && ['card_description_too_long','card_prepared_prompt_too_long','card_prompt_unusable'].includes(error.message) ? error.message : 'card_prompt_unusable';
      console.warn('[cards.prompt] preparation blocked', { code, requestId: data.requestId });
      return { ok:false, errorCode:code, errorMessage:'No image was requested. Your description is preserved.' };
    }
    // Fail closed rather than truncating or silently routing to a different model.
    const firstLimit = modelLimits.get(chosen[0]!);
    if (firstLimit !== undefined && enginePrompt.length > firstLimit) return { ok:false, errorCode:'card_model_prompt_limit', errorMessage:'The configured image model cannot accept this prompt length.' };
    const genLog = await import("./generation-log.server");
    const requestId = data.requestId;
    let providerAttempt = 0;
    let winningAttempt = 0;
    // The generator whose picture is kept, for the origin record of the card.
    let winningKey = "";
    const failAttempt = (e: { code: string; message: string }, taskUuid?: string | null) =>
      genLog.updateGenerationLog(requestId, providerAttempt, {
        outcome: "failed",
        error_code: e.code.slice(0, 80),
        error_message: e.message.slice(0, 500),
        provider_task_uuid: taskUuid ?? null,
        completed_at: new Date().toISOString(),
      });

    for (const key of chosen) {
      const limit = modelLimits.get(key);
      if (limit !== undefined && enginePrompt.length > limit) { lastError = { code:'card_model_prompt_limit', message:'The image model cannot accept this prompt length.' }; break; }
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
            attempt.provider(key, (checkpoint) => runwareRenderImageBytes({ generatorKey: key, air: ADDED_RUNWARE[key], prompt: enginePrompt, aspectRatio, referenceImages: references.urls, checkpoint })),
            { functionId: "greeting_cards.image", jobKey: `greeting_cards.image:${requestId}` },
          );
          imageBytes = rendered.bytes;
          imageContentType = rendered.contentType;
          imageExtension = rendered.fileExtension;
          winningAttempt = providerAttempt;
          winningKey = key;
          await genLog.updateGenerationLog(requestId, providerAttempt, {
            outcome: "generated",
            model: rendered.model,
            provider_task_uuid: rendered.taskUUID,
            generated_at: new Date().toISOString(),
          });
          break;
        } catch (caught) {
          // Waiting for a generator is not a failure: nothing was sent, the attempt stays reserved.
          if (isQueueSignal(caught)) throw caught;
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
            attempt.provider(key, (checkpoint) => renderGptImage({ quality: gpt.quality, prompt: enginePrompt, aspectRatio, checkpoint,
              ...(referenceProfiles.has(key) ? {referenceRequest:{version:referenceProfiles.get(key)!.version,input:cardReferenceInput(referenceProfiles.get(key)!,enginePrompt,references.urls)}} : {}) })),
            { functionId: "greeting_cards.image", jobKey: `greeting_cards.image:${requestId}` },
          );
          imageBytes = rendered.bytes;
          imageContentType = rendered.contentType;
          imageExtension = rendered.fileExtension;
          winningAttempt = providerAttempt;
          winningKey = key;
          await genLog.updateGenerationLog(requestId, providerAttempt, {
            outcome: "generated",
            model: "openai/gpt-image-1.5",
            generated_at: new Date().toISOString(),
          });
          break;
        } catch (caught) {
          // Waiting for a generator is not a failure: nothing was sent, the attempt stays reserved.
          if (isQueueSignal(caught)) throw caught;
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
        const profile=referenceProfiles.get(key);
        const textProfile=textImageProfiles.get(key);
        const { imageUrl } = await withGeneratorSlot(key, () => attempt.provider(key, (checkpoint) => runModel(model, enginePrompt, 120_000, checkpoint,profile ? {version:profile.version,input:cardReferenceInput(profile,enginePrompt,references.urls)} : textProfile ? {version:textProfile.version,input:{...textProfile.constants,prompt:enginePrompt}} : undefined, aspectRatio)), { functionId: "greeting_cards.image", jobKey: `greeting_cards.image:${requestId}` });
        imageSource = imageUrl;
        winningAttempt = providerAttempt;
          winningKey = key;
        await genLog.updateGenerationLog(requestId, providerAttempt, {
          outcome: "generated",
          model,
          generated_at: new Date().toISOString(),
        });
        break;
      } catch (caught) {
          // Waiting for a generator is not a failure: nothing was sent, the attempt stays reserved.
          if (isQueueSignal(caught)) throw caught;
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
        language: data.language ?? "en",
        reference_photo_ids: data.photoIds ?? [],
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
    // Origin record for AI content marking: this picture was made by a generator. Never interrupts the order.
    {
      const marking = await import("@/lib/content-marking/products.server");
      await marking.noteContentOperation({
        ...marking.contentKeys.card(row.id), media: "image", kind: "ai_generate", operationKey: `create_card:artwork:${row.id}`,
        userId: context.userId, projectId: row.id, orderId: data.sessionKey || null,
        provider: winningKey ? (isRunwareImageKey(winningKey) ? "runware" : "replicate") : null, generator: winningKey || null,
      });
    }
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

    // Each successful generation is a new independent card. No earlier card is archived.

    return {
      ok: true,
      cardId: row.id,
      storagePath,
      imageUrl: signed.data?.signedUrl ?? "",
    };
      },
    });
}


/** The queue's view of one run. */
export async function cardImageJob(input: unknown, ownerId: string): Promise<JobOutcome> {
  const result = await runCardImage(input as CardImageInput, ownerId);
  if (result.ok) return { status: "completed", result: { ok: true, cardId: result.cardId } };
  // Another runner still holds this attempt: the job keeps its turn.
  if (result.errorCode === "generation_pending") return { status: "waiting" };
  const stored = { ok: false, errorCode: result.errorCode, errorMessage: result.errorMessage };
  if (result.errorCode === "generation_uncertain") return { status: "needs_review", code: result.errorCode, result: stored };
  if (result.errorCode === "no_generator") return { status: "unavailable", code: result.errorCode, result: stored };
  return { status: "failed", code: result.errorCode, result: stored };
}

/**
 * The customer's answer for a stored job. A finished job is answered from the
 * attempt reservation itself (the stored picture with a fresh link, or the
 * recorded refusal) — that path never generates anything.
 */
export async function cardImageFromJob(view: JobView, input: CardImageInput, userId: string): Promise<GenerateCardResult> {
  if (view.status === "waiting" || view.status === "submitting") {
    return {
      ok: false,
      errorCode: "generation_queued",
      errorMessage: "All generators are busy. The request is stored and will be made as soon as one is free.",
      queued: { jobId: view.jobId },
    };
  }
  if (view.status === "completed") return runCardImage(input, userId);
  const stored = view.result as { errorCode?: unknown; errorMessage?: unknown } | null;
  return {
    ok: false,
    errorCode: typeof stored?.errorCode === "string" ? stored.errorCode : view.status === "needs_review" ? "generation_uncertain" : (view.code ?? "generation_failed"),
    errorMessage: typeof stored?.errorMessage === "string" ? stored.errorMessage : "The generation did not complete.",
  };
}
