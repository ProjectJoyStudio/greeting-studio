// The single place where Project Joy decides which voice studio speaks a
// greeting. The administrator's choice in the Admin Panel is the source of
// truth: the configured engine is asked first, and the configured backup only
// after a real technical failure. One greeting stays one operation.

import { getVoiceEngine, DEFAULT_VOICE_PROVIDER, RUNWARE_ADDED_VOICE_ENGINE } from "./providers.server";
import type { SynthesisRequest, SynthesisResult } from "./providers.server";

/** Engines an administrator may choose for the Personal Video voice. */
const VOICE_GENERATORS = ["elevenlabs_tts", "rw_fish_s21_pro"];

/** Engines that reproduce a voice from an authorized reference recording. */
const REFERENCE_ENGINES = new Set(["rw_fish_s21_pro"]);

/** The voice engine that serves one configured generator key. */
function engineIdFor(generatorKey: string): string {
  return generatorKey === "elevenlabs_tts" ? "elevenlabs" : generatorKey;
}

export interface SpokenResult extends SynthesisResult {
  /** The studio that actually spoke this greeting. */
  providerId: string;
  /** Name of the model, as shown in the order facts. */
  modelLabel: string;
  /** Voice credits charged per character when the studio reports none. */
  creditMultiplier: number;
}

async function elevenLabsModel(): Promise<{ modelKey: string; label: string; multiplier: number }> {
  const { getProductionVoiceModelInfo } = await import("@/lib/admin/voice-settings/models.server");
  const info = await getProductionVoiceModelInfo("elevenlabs");
  return { modelKey: info.modelKey, label: info.label, multiplier: info.creditMultiplier };
}

/**
 * Speaks one text.
 *
 * A personal, cloned voice always stays with the studio that holds the clone —
 * its routing is never changed. Every other voice follows the configured
 * primary engine, with the configured backup used only when the primary fails
 * for a technical reason.
 */
export async function speak(args: {
  request: Omit<SynthesisRequest, "modelId">;
  /** True when the voice is a cloned personal voice of the customer. */
  personal: boolean;
  /** The studio the chosen voice belongs to. */
  voiceProvider: string;
  /** The voice exactly as the customer chose it, used to find its recording. */
  selection?: string;
  /** Owner of a personal voice, needed to read their own recording. */
  userId?: string;
  /** The order this greeting belongs to, so a failure can be looked up later. */
  projectId?: string;
}): Promise<SpokenResult> {
  const order: string[] = [];
  const cloneKey = args.voiceProvider === "elevenlabs" ? "elevenlabs_tts" : args.voiceProvider;

  const { generatorOrder, customGeneratorsFor } = await import("@/lib/admin/generators/runtime.server");
  // Speech models a Super Admin added and switched on. An added ElevenLabs
  // model speaks stock voices only: a cloned voice stays with its own studio
  // model below. An added Runware model speaks only what its stored settings
  // allow; a request it may not speak is never sent to it.
  const added = (await customGeneratorsFor("personal_video.voice").catch(() => []))
    .filter((r) => r.contract === "elevenlabs_speech" || (r.contract === "runware_speech" && r.profile?.kind === "runware_speech"));
  const speechProfileOf = (key: string) => {
    const record = added.find((r) => r.key === key);
    return record?.contract === "runware_speech" && record.profile?.kind === "runware_speech" ? record.profile : null;
  };
  const configured = await generatorOrder("personal_video.voice", [...VOICE_GENERATORS, ...added.map((r) => r.key)]);

  if (args.personal) {
    // A cloned voice stays either with the studio that holds the clone, or with
    // a studio that reproduces it from the customer's own recording.
    order.push(...configured.filter((key) => {
      const profile = speechProfileOf(key);
      return REFERENCE_ENGINES.has(key) || key === cloneKey || (profile?.voice === "reference" && profile.personal);
    }));
    if (order.length === 0) order.push(cloneKey);
  } else {
    order.push(...configured);
    if (order.length === 0) {
      order.push((args.voiceProvider || DEFAULT_VOICE_PROVIDER) === "elevenlabs" ? "elevenlabs_tts" : cloneKey);
    }
  }

  // The same recording is used by every engine in the route, so a backup never
  // changes how the greeting sounds. It is read once and only when needed.
  let reference: { audio: string; text: string } | null | undefined;
  const referenceFor = async (): Promise<{ audio: string; text: string } | null> => {
    if (reference !== undefined) return reference;
    const { resolveVoiceReference } = await import("./voice-reference.server");
    reference = await resolveVoiceReference({
      selection: args.selection || args.request.voiceId,
      userId: args.userId,
      language: args.request.language,
    }).catch(() => null);
    return reference;
  };

  let lastError: unknown = null;
  const { attemptJobKey, mayFailover, isQueueSignal } = await import("@/lib/admin/generators/failover");
  // One authorized voice request: the same identity for every studio it is offered to.
  const jobKey = attemptJobKey("personal_video.voice");
  for (const key of order) {
    const addedModel = added.find((r) => r.key === key);
    const speechProfile = speechProfileOf(key);
    // An added Runware model is recorded under its own key; the other engines keep their names.
    const engineId = speechProfile ? RUNWARE_ADDED_VOICE_ENGINE : addedModel ? "elevenlabs" : engineIdFor(key);
    const providerId = speechProfile ? key : engineId;
    if (speechProfile) {
      // Decided before anything is sent: the voice is never exchanged, the text
      // never cut and the language never guessed to make a model fit.
      const { speechRefusal } = await import("@/lib/admin/generators/runware-speech");
      let refusal: string | null = speechRefusal(speechProfile, {
        personal: args.personal,
        voiceStudio: args.voiceProvider || DEFAULT_VOICE_PROVIDER,
        language: args.request.language,
        characters: args.request.text.length,
      });
      if (!refusal && speechProfile.voice === "reference") {
        const recording = await referenceFor();
        if (!recording?.audio || (speechProfile.transcript && !recording.text)) refusal = "reference_missing";
      }
      if (refusal) {
        const voiceReason = refusal === "personal_voice" || refusal === "voice_not_offered" || refusal === "reference_missing";
        lastError ??= new Error(`${voiceReason ? "voice_not_available" : "voice_service_unavailable"}:model_${refusal}`);
        continue;
      }
    }
    try {
      const engine = getVoiceEngine(engineId);
      const isElevenLabs = engineId === "elevenlabs";
      const model = speechProfile && addedModel
        ? { modelKey: addedModel.model, label: addedModel.displayName, multiplier: 1 }
        : addedModel
        ? {
            modelKey: addedModel.model,
            label: addedModel.displayName,
            multiplier: addedModel.profile?.kind === "elevenlabs_speech" ? (addedModel.profile.creditMultiplier ?? 1) : 1,
          }
        : isElevenLabs
        ? await elevenLabsModel()
        : await (async () => {
            const { RUNWARE_SPEECH_MODELS } = await import("@/lib/runware/catalog");
            const entry = RUNWARE_SPEECH_MODELS[key];
            return { modelKey: entry?.air ?? key, label: entry?.label ?? key, multiplier: 1 };
          })();

      const needsReference = REFERENCE_ENGINES.has(key) || speechProfile?.voice === "reference";
      const { withGeneratorSlot } = await import("@/lib/admin/generators/runtime.server");
      const voiceReference = needsReference ? await referenceFor() : null;
      const result = await withGeneratorSlot(key, () =>
        engine.synthesize({
          ...args.request,
          modelId: model.modelKey,
          reference: voiceReference,
          ...(speechProfile && addedModel
            ? { adapter: { key, model: addedModel.model, profile: speechProfile, costUsd: addedModel.costUsd } }
            : {}),
        }), { functionId: "personal_video.voice", jobKey });
      if (!result.audio || result.audio.byteLength === 0) throw new Error("voice_empty_response");
      return {
        ...result,
        providerId,
        modelLabel: model.label,
        creditMultiplier: model.multiplier,
      };
    } catch (error) {
      // Waiting in the shared queue is not a failure of any studio: nothing was
      // sent, nothing is logged as failed and no other studio is tried.
      if (isQueueSignal(error)) throw error;
      lastError = error;
      const message = error instanceof Error ? error.message : "unknown_error";
      console.error(`[pvg-voice] engine "${key}" failed:`, error);
      // Every studio that could not speak is written down, so a failure of the
      // first studio stays visible even when the backup succeeds. Only the
      // engine, the voice and a plain message are kept — never keys or audio.
      if (args.projectId && args.userId) {
        const { logVoiceRequest } = await import("./voice.server");
        await logVoiceRequest({
          projectId: args.projectId,
          userId: args.userId,
          provider: key,
          voiceId: args.request.voiceId,
          language: args.request.language,
          characterCount: args.request.text.length,
          generationMs: 0,
          success: false,
          errorMessage: message.slice(0, 300),
        }).catch(() => undefined);
      }
      // A studio that may already be speaking the greeting is never doubled by another one.
      if (!mayFailover(error)) break;
    }
  }

  throw lastError instanceof Error ? lastError : new Error("voice_service_unavailable");
}
