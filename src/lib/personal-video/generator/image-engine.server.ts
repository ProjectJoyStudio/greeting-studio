// ---------------------------------------------------------------------------
// Independent starting-scene image engine of the Personal Video Greeting
// section. The engine is chosen through configuration, never hardcoded into
// the page, so it can be swapped later without rebuilding the flow.
//
//   image_generator = FLUX_2_MAX   (current setting, best identity keeping)
//
// Override with the environment variable PVG_IMAGE_GENERATOR, for example:
//   PVG_IMAGE_GENERATOR=FLUX_2_PRO
// A specific Replicate model may still be forced with PVG_IMAGE_MODEL.
//
// This module shares no state, no client and no configuration with the
// greeting-card or live-card generators.
// ---------------------------------------------------------------------------

import type { SceneAdapterSnapshot } from "@/lib/admin/generators/scene-image";

const API_BASE = "https://api.replicate.com/v1";

/** The engine used when nothing is configured. */
export const PVG_DEFAULT_ENGINE = "FLUX_2_MAX";

type EngineDefinition = {
  /** Stable key stored with every scene. */
  key: string;
  /** Replicate model the engine talks to. */
  model: string;
  /** Builds the engine-specific request body. */
  buildInput: (input: { prompt: string; referenceUrls: string[] }) => Record<string, unknown>;
};

const ENGINES: Record<string, EngineDefinition> = {
  FLUX_2_MAX: {
    key: "flux2_max",
    model: "black-forest-labs/flux-2-max",
    buildInput: ({ prompt, referenceUrls }) => ({
      prompt,
      input_images: referenceUrls.slice(0, 8),
      aspect_ratio: "16:9",
      resolution: "2 MP",
      output_format: "jpg",
      safety_tolerance: 2,
    }),
  },
  FLUX_2_PRO: {
    key: "flux2_pro",
    model: "black-forest-labs/flux-2-pro",
    buildInput: ({ prompt, referenceUrls }) => ({
      prompt,
      input_images: referenceUrls.slice(0, 8),
      aspect_ratio: "16:9",
      output_format: "jpg",
      safety_tolerance: 2,
    }),
  },
};

function engine(): EngineDefinition {
  const name = (process.env["PVG_IMAGE_GENERATOR"] || PVG_DEFAULT_ENGINE).trim().toUpperCase();
  const chosen = ENGINES[name] ?? ENGINES[PVG_DEFAULT_ENGINE]!;
  const override = process.env["PVG_IMAGE_MODEL"];
  return override ? { ...chosen, model: override } : chosen;
}

/** Engine keys as they appear in the Admin Panel's Generator Control Centre. */
const ENGINE_BY_ADMIN_KEY: Record<string, string> = {
  flux2_max: "FLUX_2_MAX",
  flux2_pro: "FLUX_2_PRO",
};

/** Prefix of a render that runs at Runware instead of Replicate. */
const RUNWARE_PREFIX = "runware:";

const SCENE_FUNCTION = "personal_video.start_scene";

/** What a scene's own record keeps about its generator before anything is sent. */
export interface SceneEngineRecord {
  key: string;
  /** The model identifier exactly as the provider receives it. */
  model: string;
  /** Provider, exact version and adapter settings of an administrator-added model. */
  adapter: SceneAdapterSnapshot | null;
}

type SceneChoice =
  | { via: "replicate"; key: string; model: string; engine: EngineDefinition }
  | { via: "runware"; key: string; model: string }
  | { via: "added"; key: string; model: string; adapter: SceneAdapterSnapshot };

/**
 * The engine of one NEW scene, resolved once: the place in the generator
 * queue, the record written before sending and the request itself all use
 * this one answer, so a settings change during the wait cannot move the scene
 * to another model. The administrator's saved routing decides; an engine that
 * is not selected is never used.
 */
async function chooseSceneEngine(): Promise<SceneChoice> {
  const { generatorOrder, customGeneratorsFor } = await import("@/lib/admin/generators/runtime.server");
  const { RUNWARE_SCENE_IMAGE_KEYS, RUNWARE_IMAGE_MODELS } = await import("@/lib/runware/catalog");
  const added = await customGeneratorsFor(SCENE_FUNCTION);
  const order = await generatorOrder(SCENE_FUNCTION, [
    ...Object.keys(ENGINE_BY_ADMIN_KEY),
    ...RUNWARE_SCENE_IMAGE_KEYS,
    ...added.map((record) => record.key),
  ]);
  const key = order[0];
  if (!key) throw new Error("No scene generator is configured right now.");

  const name = ENGINE_BY_ADMIN_KEY[key];
  const builtIn = name ? ENGINES[name] : undefined;
  if (builtIn) {
    const override = process.env["PVG_IMAGE_MODEL"];
    const engine = override ? { ...builtIn, model: override } : builtIn;
    return { via: "replicate", key: engine.key, model: engine.model, engine };
  }
  const runware = RUNWARE_SCENE_IMAGE_KEYS.includes(key) ? RUNWARE_IMAGE_MODELS[key] : undefined;
  if (runware) return { via: "runware", key, model: runware.air };

  // An administrator-added model runs only from its stored, validated profile.
  const record = added.find((item) => item.key === key);
  const { sceneModelExcluded } = await import("@/lib/admin/generators/scene-image");
  const profile = record?.profile;
  if (record && !sceneModelExcluded(record.provider, record.model)) {
    if (record.provider === "Replicate" && profile?.kind === "replicate_scene") {
      return { via: "added", key, model: record.model, adapter: { v: 1, provider: "Replicate", model: record.model, version: profile.version, profile } };
    }
    if (record.provider === "Runware" && profile?.kind === "runware_scene") {
      return { via: "added", key, model: record.model, adapter: { v: 1, provider: "Runware", model: record.model, version: null, profile } };
    }
  }
  throw new Error("No scene generator is configured right now.");
}

/** Key of the engine currently in use, stored with every generated scene. */
export function pvgEngineKey(): string {
  return engine().key;
}

/** Replicate model currently in use. */
export function pvgEngineModel(): string {
  return engine().model;
}

export type PvgEngineErrorCode =
  | "missing_token"
  | "invalid_token"
  | "insufficient_credit"
  | "rate_limited"
  | "api_error"
  | "generation_failed";

export class PvgEngineError extends Error {
  code: PvgEngineErrorCode;
  constructor(code: PvgEngineErrorCode, message: string) {
    super(message);
    this.name = "PvgEngineError";
    this.code = code;
  }
}

function token(): string {
  const value = process.env["PVG_IMAGE_API_TOKEN"] || process.env["REPLICATE_API_TOKEN"] || "";
  if (!value) {
    throw new PvgEngineError("missing_token", "The starting-scene engine is not configured.");
  }
  return value;
}

function codeForStatus(status: number): PvgEngineErrorCode {
  if (status === 401 || status === 403) return "invalid_token";
  if (status === 402) return "insufficient_credit";
  if (status === 429) return "rate_limited";
  return "api_error";
}

export interface PvgStartResult {
  predictionId: string;
  model: string;
  engineKey: string;
}

/**
 * Starts one starting-scene render and returns immediately. The work then
 * continues on the engine, so the person may safely leave the page.
 */
export async function startSceneRender(input: {
  prompt: string;
  referenceUrls: string[];
  /** The scene's own record: its identity in the shared generator queue. */
  job: {
    sceneId: string;
    /** How long this call itself waits for a free place. */
    waitMs?: number;
    /** How long the scene may keep its turn in the queue after this call ends. */
    holdSeconds?: number;
    /** Durable checkpoint, taken with a place in hand and before anything is sent. */
    beforeSubmit: (engine: SceneEngineRecord) => Promise<void>;
  };
}): Promise<PvgStartResult> {
  // The engine is chosen once per scene; everything below uses that one choice.
  const choice = await chooseSceneEngine();
  // The scene takes a place of its generator like every other job: when all
  // places are taken it waits its turn instead of being sent on top.
  const { withGeneratorSlot } = await import("@/lib/admin/generators/runtime.server");
  return withGeneratorSlot(
    choice.key,
    async () => {
      await input.job.beforeSubmit({
        key: choice.key,
        model: choice.model,
        adapter: choice.via === "added" ? choice.adapter : null,
      });
      return sendSceneRender(input, choice);
    },
    {
      functionId: SCENE_FUNCTION,
      jobKey: `${SCENE_FUNCTION}:${input.job.sceneId}`,
      ...(input.job.waitMs !== undefined ? { waitMs: input.job.waitMs } : {}),
      ...(input.job.holdSeconds !== undefined ? { holdSeconds: input.job.holdSeconds } : {}),
    },
  );
}

async function sendSceneRender(
  input: { prompt: string; referenceUrls: string[] },
  choice: SceneChoice,
): Promise<PvgStartResult> {
  if (choice.via === "added") return sendAddedSceneRender(input, choice.key, choice.adapter);

  // Runware engines keep the identity of the reference photographs through
  // their own reference-image input.
  if (choice.via === "runware") {
    const { runwareStartImage, RunwareError } = await import("@/lib/runware/runware.server");
    try {
      const taskUUID = await runwareStartImage({
        generatorKey: choice.key,
        prompt: input.prompt,
        aspectRatio: "16:9",
        referenceImages: input.referenceUrls,
      });
      return { predictionId: `${RUNWARE_PREFIX}${taskUUID}`, model: choice.model, engineKey: choice.key };
    } catch (err) {
      const code = err instanceof RunwareError ? err.code : "api_error";
      throw new PvgEngineError(
        code as PvgEngineErrorCode,
        err instanceof Error ? err.message : "The scene engine could not be reached.",
      );
    }
  }

  const res = await fetch(`${API_BASE}/models/${choice.model}/predictions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ input: choice.engine.buildInput(input) }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new PvgEngineError(
      codeForStatus(res.status),
      `Starting-scene engine error [${res.status}]: ${body.slice(0, 300)}`,
    );
  }
  const prediction = (await res.json()) as { id?: string };
  if (!prediction.id) {
    throw new PvgEngineError("api_error", "The engine did not accept the request.");
  }
  return { predictionId: prediction.id, model: choice.model, engineKey: choice.key };
}

/**
 * Sends one scene to an administrator-added model, building the request only
 * from the settings recorded for this attempt. A request the model's settings
 * do not cover is refused before anything leaves the server. Failures carry
 * the provider's status number so generator monitoring can see them.
 */
async function sendAddedSceneRender(
  input: { prompt: string; referenceUrls: string[] },
  key: string,
  adapter: SceneAdapterSnapshot,
): Promise<PvgStartResult> {
  const scenes = await import("@/lib/admin/generators/scene-image");
  const refused = () => Object.assign(
    new PvgEngineError("api_error", "This engine does not accept that many reference portraits; nothing was sent."),
    { notSent: true },
  );

  if (adapter.profile.kind === "runware_scene") {
    const taskUUID = crypto.randomUUID();
    const built = scenes.runwareSceneTask(adapter.model, adapter.profile, input, taskUUID);
    if (!built.ok) throw refused();
    const { runwareTasks, RunwareError } = await import("@/lib/runware/runware.server");
    try {
      await runwareTasks([built.value]);
    } catch (err) {
      const known = err instanceof RunwareError ? err : null;
      const failure = new PvgEngineError(
        (known?.code ?? "api_error") as PvgEngineErrorCode,
        err instanceof Error ? err.message : "The scene engine could not be reached.",
      );
      throw known?.httpStatus != null ? Object.assign(failure, { status: known.httpStatus }) : failure;
    }
    return { predictionId: `${RUNWARE_PREFIX}${taskUUID}`, model: adapter.model, engineKey: key };
  }

  const built = scenes.replicateSceneInput(adapter.profile, input);
  if (!built.ok) throw refused();
  // The recorded version runs, never whatever is the latest one by now.
  const res = await fetch(`${API_BASE}/predictions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ version: adapter.profile.version, input: built.value }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw Object.assign(
      new PvgEngineError(codeForStatus(res.status), `Starting-scene engine error [${res.status}]: ${body.slice(0, 300)}`),
      { status: res.status },
    );
  }
  const prediction = (await res.json()) as { id?: string };
  if (!prediction.id) throw new PvgEngineError("api_error", "The engine did not accept the request.");
  return { predictionId: prediction.id, model: adapter.model, engineKey: key };
}

export type PvgProgress =
  | { state: "processing" }
  | { state: "ready"; url: string; contentType: string; fileExtension: string }
  | { state: "failed"; errorCode: string; errorMessage: string };

/**
 * Asks the engine to stop one running render. Never throws: when the render
 * can no longer be stopped we simply drop its result later.
 */
export async function cancelSceneRender(predictionId: string): Promise<boolean> {
  // Runware jobs cannot be recalled; their result is simply dropped later.
  if (predictionId.startsWith(RUNWARE_PREFIX)) return false;
  try {
    const res = await fetch(`${API_BASE}/predictions/${predictionId}/cancel`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token()}` },
    });
    return res.ok;
  } catch {
    return false;
  }
}

function extractUrl(output: unknown): string | null {
  if (typeof output === "string") return output;
  if (Array.isArray(output)) {
    const first = output.find((v) => typeof v === "string");
    return typeof first === "string" ? first : null;
  }
  if (output && typeof output === "object") {
    const maybe = (output as Record<string, unknown>)["url"];
    if (typeof maybe === "string") return maybe;
  }
  return null;
}

/** Asks the engine how one running render is doing. Never throws. */
export async function pollSceneRender(predictionId: string): Promise<PvgProgress> {
  if (predictionId.startsWith(RUNWARE_PREFIX)) {
    const { runwareProgress } = await import("@/lib/runware/runware.server");
    const state = await runwareProgress(predictionId.slice(RUNWARE_PREFIX.length));
    if (state.state === "processing") return { state: "processing" };
    if (state.state === "failed") {
      return { state: "failed", errorCode: state.errorCode, errorMessage: state.errorMessage };
    }
    return { state: "ready", url: state.url, contentType: "image/jpeg", fileExtension: "jpg" };
  }
  try {
    const res = await fetch(`${API_BASE}/predictions/${predictionId}`, {
      headers: { Authorization: `Bearer ${token()}` },
    });
    if (!res.ok) {
      if (res.status === 404) {
        return { state: "failed", errorCode: "not_found", errorMessage: "The render was lost." };
      }
      return { state: "processing" };
    }
    const prediction = (await res.json()) as {
      status?: string;
      output?: unknown;
      error?: unknown;
    };
    if (prediction.status === "starting" || prediction.status === "processing") {
      return { state: "processing" };
    }
    if (prediction.status !== "succeeded") {
      const detail =
        typeof prediction.error === "string"
          ? prediction.error
          : JSON.stringify(prediction.error ?? null);
      return {
        state: "failed",
        errorCode: "generation_failed",
        errorMessage: detail.slice(0, 300),
      };
    }
    const url = extractUrl(prediction.output);
    if (!url) {
      return {
        state: "failed",
        errorCode: "no_output",
        errorMessage: "The engine returned no picture.",
      };
    }
    return { state: "ready", url, contentType: "image/jpeg", fileExtension: "jpg" };
  } catch (err) {
    return {
      state: "failed",
      errorCode: "engine_unreachable",
      errorMessage: err instanceof Error ? err.message : "The engine could not be reached.",
    };
  }
}
