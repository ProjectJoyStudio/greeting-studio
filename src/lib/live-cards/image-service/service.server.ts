import { isQueueSignal } from "@/lib/admin/generators/failover";
import { ImageAttemptError, type ImageAttempt } from "@/lib/image-attempts.server";
import type { ImagePredictionCheckpoint } from "@/lib/image-attempt-policy";

// The Live Cards image service. Everything the Live Cards section needs for a
// starting picture goes through here: its own queue, its own configuration,
// its own logging and its own failure handling.
//
// Primary  — the low-cost engine of this service (own integration).
// Backup   — the existing high-cost engines. CURRENTLY DISABLED: automatic
//            fallback is off, so a failed request stops and is reported to the
//            person, who may try again. The integration stays in place for
//            later use and is guarded by two explicit switches.

import type { CardReferenceProfile } from "@/lib/greeting-card/photo-reference";
import { primaryCostUsd } from "./config.server";
import { LiveImageError, MODEL_BY_KEY, renderPrimaryImage } from "./client.server";
import { logError, logInfo, logWarn } from "./log.server";
import { queueStats, QueueFullError, QueueTimeoutError, withImageSlot } from "./queue.server";

export type LiveCardImageResult = {
  url: string;
  /** Set when the engine returned the picture inline instead of by URL. */
  bytes?: Uint8Array;
  contentType: string;
  fileExtension: string;
  generatorKey: string;
  generatorModel: string;
  usedBackup: boolean;
};

export type LiveCardImageFailure = {
  code: string;
  message: string;
};

export class LiveCardImageServiceError extends Error {
  code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "LiveCardImageServiceError";
    this.code = code;
  }
}

/**
 * OpenAI start-image engines, served through the server-side Replicate
 * adapter. Whether one of them runs is decided solely by Admin → Generators;
 * they are never connected to the animation stage.
 */
const OPENAI_START_IMAGE: Record<string, { model: string; quality: "low" | "medium" | "high" }> = {
  gpt_image_15_medium: { model: "openai/gpt-image-1.5", quality: "medium" },
};

/**
 * Every start-image engine an administrator may route to this section, in one
 * list. The saved Admin → Generators configuration decides which of them runs
 * and in which order — nothing here is chosen implicitly.
 */
export async function engineKeys(): Promise<string[]> {
  const { RUNWARE_CARD_IMAGE_KEYS } = await import("@/lib/runware/catalog");
  const { customGeneratorsFor } = await import("@/lib/admin/generators/runtime.server");
  return [
    ...Object.keys(MODEL_BY_KEY),
    ...Object.keys(OPENAI_START_IMAGE),
    ...RUNWARE_CARD_IMAGE_KEYS,
    // Models an administrator added and activated for this function.
    ...(await customGeneratorsFor("live_cards.start_image")).map((r) => r.key),
  ];
}

type EngineRender = {
  url: string;
  bytes?: Uint8Array;
  contentType: string;
  fileExtension: string;
  model: string;
  costUsd?: number;
  /** reported = the provider stated the amount; estimated = a configured price per picture. */
  costBasis?: "reported" | "estimated";
  /** The provider's own identifier of the request, when it gave one. */
  operationId?: string;
};

type EngineFailure = { code: string; message: string };

/** Verified reference photographs of one request: their short-lived private links and the total face count. */
export type LiveReferences = { urls: string[]; faces: number };

/**
 * The engines that may take this request, in the administrator's order. With
 * photographs only an engine whose Live Cards photo settings and published
 * inputs accept this exact number of photographs, faces and picture shape is
 * kept (with the exact request profile for Replicate models). Without
 * photographs an engine is kept unless the administrator switched photo-free
 * generation off for it.
 */
export async function photoEngines(order: string[], references: LiveReferences, aspectRatio: string): Promise<Map<string, CardReferenceProfile | null>> {
  const { cardPhotoPolicy, acceptsCardPhotos } = await import("@/lib/greeting-card/photos.server");
  const policy = await cardPhotoPolicy("live_card");
  const allowed = new Map<string, CardReferenceProfile | null>();
  const count = references.urls.length;
  if (!count) {
    for (const key of order) if (policy.find((m) => m.key === key)?.withoutPhotos !== false) allowed.set(key, null);
    return allowed;
  }
  const { isRunwareImageKey, RUNWARE_IMAGE_MODELS } = await import("@/lib/runware/catalog");
  const { customGenerator } = await import("@/lib/admin/generators/runtime.server");
  const { cardReferenceProfile } = await import("@/lib/greeting-card/photo-reference");
  const { readCatalogModel } = await import("@/lib/admin/generators/catalog.server");
  const { aspectFor } = await import("@/lib/replicate/gpt-image.server");
  for (const key of order) {
    const settings = policy.find((m) => m.key === key);
    if (!settings || !acceptsCardPhotos(settings, count, references.faces)) continue;
    const added = await customGenerator(key);
    if (added ? added.provider === "Runware" : isRunwareImageKey(key)) {
      // Only catalogue Runware models with confirmed reference support; an added model would drop them.
      if (!added && RUNWARE_IMAGE_MODELS[key]?.supportsReferenceImages) allowed.set(key, null);
      continue;
    }
    const openAi = OPENAI_START_IMAGE[key];
    const model = added ? (added.provider === "Replicate" ? added.model : null) : (openAi?.model ?? MODEL_BY_KEY[key] ?? null);
    if (!model) continue;
    // The OpenAI engine keeps the shape mapping it already uses without photographs.
    const profile = cardReferenceProfile(await readCatalogModel("Replicate", model), openAi ? aspectFor(aspectRatio) : aspectRatio);
    if (!profile || count > profile.max || count < profile.min) continue;
    allowed.set(key, profile);
  }
  return allowed;
}

/** Nothing was sent: the engine cannot carry the requested photographs. */
function photosRefused(): LiveImageError {
  return new LiveImageError("api_error", "This engine cannot use the requested photographs.", null, "rejected");
}

/** Runs exactly one engine, whichever provider it belongs to. */
async function renderWithEngine(
  key: string,
  input: { prompt: string; aspectRatio: string; photos?: { urls: string[]; profile: CardReferenceProfile | null } },
  checkpoint?: ImagePredictionCheckpoint,
): Promise<EngineRender> {
  // Requested photographs are sent with the request or the engine is refused — never left out.
  const urls = input.photos?.urls ?? [];
  const profile = input.photos?.profile ?? null;
  const { cardReferenceInput } = await import("@/lib/greeting-card/photo-reference");
  const referenceRequest = urls.length && profile
    ? { version: profile.version, input: cardReferenceInput(profile, input.prompt, urls) }
    : undefined;
  const { isRunwareImageKey } = await import("@/lib/runware/catalog");
  const { customGenerator } = await import("@/lib/admin/generators/runtime.server");
  // The model identifier the administrator entered is what the provider receives.
  const added = await customGenerator(key);
  if (added && added.provider === "Replicate") {
    if (urls.length && !referenceRequest) throw photosRefused();
    const rendered = await renderPrimaryImage(input.prompt, input.aspectRatio, added.model, checkpoint, true, referenceRequest);
    return {
      url: rendered.url,
      contentType: rendered.contentType,
      fileExtension: rendered.fileExtension,
      model: rendered.model,
      // The price per generation an administrator entered for this added model, when there is one.
      ...(typeof added.costUsd === "number" && added.costUsd > 0 ? { costUsd: added.costUsd, costBasis: "estimated" as const } : {}),
    };
  }
  if (added && added.provider !== "Runware") {
    throw new LiveImageError("api_error", "This engine cannot render a start picture.");
  }

  if (added || isRunwareImageKey(key)) {
    const { runwareRenderImage } = await import("@/lib/runware/runware.server");
    if (urls.length) {
      const { RUNWARE_IMAGE_MODELS } = await import("@/lib/runware/catalog");
      if (added || !RUNWARE_IMAGE_MODELS[key]?.supportsReferenceImages) throw photosRefused();
    }
    const rendered = await runwareRenderImage({
      ...(urls.length ? { referenceImages: urls } : {}),
      generatorKey: key,
      air: added?.model,
      prompt: input.prompt,
      aspectRatio: input.aspectRatio,
      checkpoint,
    });
    return {
      url: rendered.url,
      contentType: rendered.contentType,
      fileExtension: rendered.fileExtension,
      model: rendered.model,
      // Runware states the price of the request; an absent or zero figure is not a known cost.
      ...(rendered.costUsd > 0 ? { costUsd: rendered.costUsd, costBasis: "reported" as const } : {}),
      operationId: rendered.taskUUID,
    };
  }

  const openAi = OPENAI_START_IMAGE[key];
  if (openAi) {
    const { renderGptImage } = await import("@/lib/replicate/gpt-image.server");
    if (urls.length && !referenceRequest) throw photosRefused();
    const rendered = await renderGptImage({
      ...(referenceRequest ? { referenceRequest } : {}),
      quality: openAi.quality,
      prompt: input.prompt,
      aspectRatio: input.aspectRatio,
      checkpoint,
    });
    return {
      url: "",
      bytes: rendered.bytes,
      contentType: rendered.contentType,
      fileExtension: rendered.fileExtension,
      model: rendered.model,
    };
  }

  const model = MODEL_BY_KEY[key];
  if (!model) throw new LiveImageError("api_error", "This engine cannot render a start picture.");
  if (urls.length && !referenceRequest) throw photosRefused();
  const rendered = await renderPrimaryImage(input.prompt, input.aspectRatio, model, checkpoint, false, referenceRequest);
  return {
    url: rendered.url,
    contentType: rendered.contentType,
    fileExtension: rendered.fileExtension,
    model: rendered.model,
    costUsd: primaryCostUsd(),
    costBasis: "estimated",
  };
}

/** Turns any provider error into one shape, keeping the provider's own code. */
async function toFailure(err: unknown): Promise<EngineFailure> {
  const message = err instanceof Error ? err.message : "The picture could not be created.";
  if (err instanceof LiveImageError) return { code: err.code, message };
  const { RunwareError } = await import("@/lib/runware/runware.server");
  if (err instanceof RunwareError) return { code: err.code, message };
  const { GptImageError } = await import("@/lib/replicate/gpt-image.server");
  if (err instanceof GptImageError) return { code: err.code, message };
  return { code: "generation_failed", message };
}

/** Credential and billing problems that no other engine can repair. */
function isTerminal(code: string): boolean {
  return code === "missing_token" || code === "invalid_token" || code === "insufficient_credit";
}

/**
 * Creates one starting picture for a live greeting card.
 * The request is admitted by this service's own queue, rendered by the
 * primary engine and — only on confirmed non-acceptance — handed over to the
 * backup engine.
 */
export async function createLiveCardImage(input: {
  prompt: string;
  aspectRatio: string;
  requestId?: string;
  userId?: string;
  attempt: ImageAttempt;
  /** Verified personal photographs of this request; absent for a photo-free picture. */
  references?: LiveReferences;
}): Promise<LiveCardImageResult> {
  const requestId = input.requestId ?? crypto.randomUUID();
  const base = { requestId, userId: input.userId ?? null, section: "live_cards" };

  try {
    return await withImageSlot(async () => {
      logInfo("request_started", { ...base, ratio: input.aspectRatio, ...queueStats() });

      // The saved administrator configuration is the only source of truth:
      // it returns the chosen engine first and, when automatic failover is
      // switched on, the selected backup right after it.
      const { generatorOrder } = await import("@/lib/admin/generators/runtime.server");
      const configured = await generatorOrder("live_cards.start_image", await engineKeys());
      const references = input.references ?? { urls: [], faces: 0 };
      const engines = configured.length ? await photoEngines(configured, references, input.aspectRatio) : new Map<string, CardReferenceProfile | null>();
      const order = configured.filter((key) => engines.has(key));
      if (configured.length && !order.length && references.urls.length) {
        logError("request_failed", { ...base, status: "failed", code: "photo_model_unavailable" });
        throw new LiveCardImageServiceError("photo_model_unavailable", "No configured model supports this photograph and face count.");
      }

      if (!order.length) {
        const message = "No start-image engine is selected and switched on for Live Cards.";
        logError("request_failed", { ...base, status: "failed", code: "no_generator" });
        throw new LiveCardImageServiceError("no_generator", message);
      }

      let failure: EngineFailure | null = null;
      for (const [index, key] of order.entries()) {
        const role = index === 0 ? "primary" : "backup";
        try {
          // The generator's shared capacity is reserved before the attempt
          // starts; a job refused there was never sent to the provider.
          const { withGeneratorSlot } = await import("@/lib/admin/generators/runtime.server");
          const rendered = await withGeneratorSlot(key, () =>
            input.attempt.provider(key, (checkpoint) => renderWithEngine(key, {
              prompt: input.prompt, aspectRatio: input.aspectRatio,
              ...(references.urls.length ? { photos: { urls: references.urls, profile: engines.get(key) ?? null } } : {}),
            }, checkpoint)),
            { functionId: "live_cards.start_image", jobKey: `live_cards.start_image:${requestId}` });
          logInfo("request_completed", {
            ...base,
            engine: role,
            generator: key,
            model: rendered.model,
            status: "succeeded",
            costUsd: rendered.costUsd ?? null,
          });
          // Provider finance: the cost of this picture, recorded once under the attempt's identity.
          // Without a stated or configured price it is recorded as unknown. Never interrupts the order.
          {
            const { noteOperationExpense } = await import("@/lib/provider-finance/operations.server");
            await noteOperationExpense({
              source: "live_card_image", key: input.attempt.id, product: "live_card", engine: key, service: rendered.model,
              operationId: rendered.operationId ?? null, quantity: 1, unit: "picture",
              cost: typeof rendered.costUsd === "number" && rendered.costUsd > 0 && rendered.costBasis
                ? {
                    amount: rendered.costUsd, currency: "USD", basis: rendered.costBasis,
                    ...(rendered.costBasis === "estimated" ? { rate: rendered.costUsd, rateUnit: "picture" } : {}),
                  }
                : null,
            });
          }
          return {
            url: rendered.url,
            ...(rendered.bytes ? { bytes: rendered.bytes } : {}),
            contentType: rendered.contentType,
            fileExtension: rendered.fileExtension,
            generatorKey: key,
            generatorModel: rendered.model,
            usedBackup: index > 0,
          };
        } catch (err) {
          // Preserve the reservation's evidence; uncertain or accepted failures never fall through.
          // The same picture is already being made elsewhere: no second engine.
          // Nor when the job now waits in the durable queue: it keeps its turn there.
          if (isQueueSignal(err)) throw err;
          if ((err as { notSent?: unknown } | null)?.notSent === true) {
            failure = { code: "queue_full", message: "The picture generator is busy right now." };
            logWarn("engine_busy", { ...base, engine: role, generator: key, handover: order[index + 1] ?? "none" });
            continue;
          }
          if (!(err instanceof ImageAttemptError) || !err.canFallback) throw err;
          failure = await toFailure(err instanceof ImageAttemptError ? err.original : err);
          const nextKey = order[index + 1];
          logWarn("engine_failed", {
            ...base,
            engine: role,
            generator: key,
            code: failure.code,
            error: failure.message,
            handover: nextKey && !isTerminal(failure.code) ? nextKey : "none",
          });
          if (isTerminal(failure.code)) break;
        }
      }

      const final = failure ?? {
        code: "generation_failed",
        message: "The picture could not be created.",
      };
      logError("request_failed", { ...base, status: "failed", code: final.code, error: final.message });
      throw new LiveCardImageServiceError(final.code, final.message);
    });
  } catch (err) {
    if (err instanceof QueueFullError || err instanceof QueueTimeoutError) {
      logWarn("request_rejected", { ...base, status: "rejected", code: err.code });
      throw new LiveCardImageServiceError(err.code, err.message);
    }
    throw err;
  }
}
