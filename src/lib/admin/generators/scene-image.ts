// ---------------------------------------------------------------------------
// Added starting-scene models of Personal Video Greetings (client-safe: no
// keys, no network calls).
//
// A starting scene is one 16:9 JPG picture made from a text description, with
// the main person's portrait handed over as a reference when the customer
// uploaded one. An added model runs only from a stored profile:
//   • Replicate — derived from the input description the provider publishes
//     for one exact model version; that version is the one run;
//   • Runware — stated by a Super Admin from the model's documentation, with
//     fixed choices only (no parameter name and no address can be typed).
// Nothing is taken from a model's name, and no request part is sent that the
// profile does not name.
// ---------------------------------------------------------------------------

import { isSceneExcludedModel } from "@/lib/runware/catalog";
import type { CatalogModel } from "./catalog";

/** The only shape a starting scene has. */
export const SCENE_RATIO = "16:9";

// --- Replicate -------------------------------------------------------------

/** v1 mapping of a starting-scene request onto a Replicate model's inputs. */
export interface ReplicateSceneProfile {
  v: 1;
  kind: "replicate_scene";
  /** Exact model version the mapping was derived from; that version is the one run. */
  version: string;
  prompt: string;
  /** Optional input for the reference portrait; `many` = the input takes a list. */
  reference: { field: string; many: boolean };
  /** Shape input and its provider-stated 16:9 value. */
  aspect: { field: string; value: string };
  /** Output-format input and its provider-stated JPG value. */
  format: { field: string; value: string };
  output: "uri" | "uri_list";
}

/** Reference inputs as providers publish them: lists first, then single pictures. */
const REFERENCE_LISTS = ["input_images", "image_input", "reference_images"];
const REFERENCE_SINGLE = ["input_image", "reference_image"];
const FORMAT_INPUTS = ["output_format", "format"];

export type ReplicateSceneProblem =
  | "details_not_loaded" | "scene_output" | "scene_prompt" | "scene_reference" | "scene_reference_required"
  | "scene_ratio" | "scene_format" | "scene_required_input";

export type ReplicateSceneResult =
  | { ok: true; profile: ReplicateSceneProfile }
  | { ok: false; missing: ReplicateSceneProblem };

/**
 * Builds the starting-scene mapping strictly from the provider's published
 * input schema. No profile is produced when the schema lacks a text prompt, a
 * reference-picture input that may be left empty (a scene is also made from a
 * written description alone), the 16:9 shape or JPG output (the only format
 * scene storage keeps), or when it requires an input the scene request cannot
 * fill.
 */
export function deriveReplicateSceneProfile(model: CatalogModel): ReplicateSceneResult {
  const fields = model.inputFields;
  const version = model.limits?.version ?? "";
  if (!fields || !version) return { ok: false, missing: "details_not_loaded" };
  if (model.outputKind !== "uri" && model.outputKind !== "uri_list") return { ok: false, missing: "scene_output" };
  const prompt = fields["prompt"];
  if (prompt?.type !== "string" || prompt.enum?.length) return { ok: false, missing: "scene_prompt" };

  const list = REFERENCE_LISTS.find((name) => fields[name]?.type === "array");
  const single = list ? undefined : REFERENCE_SINGLE.find((name) => fields[name]?.type === "string" && !fields[name]?.enum?.length);
  const reference = list ?? single;
  if (!reference) return { ok: false, missing: "scene_reference" };
  if (fields[reference]?.required) return { ok: false, missing: "scene_reference_required" };

  const ratio = (fields["aspect_ratio"]?.enum ?? []).find((value) => value === SCENE_RATIO);
  if (typeof ratio !== "string") return { ok: false, missing: "scene_ratio" };

  const formatField = FORMAT_INPUTS.find((name) => fields[name]?.enum?.length);
  const formats = formatField ? (fields[formatField]!.enum ?? []).filter((v): v is string => typeof v === "string") : [];
  const jpg = formats.find((v) => v.toLowerCase() === "jpg") ?? formats.find((v) => v.toLowerCase() === "jpeg");
  if (!formatField || !jpg) return { ok: false, missing: "scene_format" };

  const mapped = new Set<string>(["prompt", reference, "aspect_ratio", formatField]);
  // A required input the scene request cannot fill would need invented values.
  for (const [name, field] of Object.entries(fields)) {
    if (field.required && !mapped.has(name)) return { ok: false, missing: "scene_required_input" };
  }
  return {
    ok: true,
    profile: {
      v: 1, kind: "replicate_scene", version, prompt: "prompt",
      reference: { field: reference, many: Boolean(list) },
      aspect: { field: "aspect_ratio", value: ratio },
      format: { field: formatField, value: jpg },
      output: model.outputKind,
    },
  };
}

export interface SceneAsk {
  prompt: string;
  /** Portraits of the specially added people; empty when the person is only described. */
  referenceUrls: string[];
}

/** Most reference pictures any scene request carries (the built-in engines' limit). */
const MAX_REFERENCES = 8;

export type SceneRequest<T> = { ok: true; value: T } | { ok: false; code: "too_many_references" };

/**
 * The exact Replicate input of one scene, built only from the stored profile.
 * A portrait is never silently dropped: a request with more portraits than the
 * model's reference input takes is refused before anything is sent.
 */
export function replicateSceneInput(profile: ReplicateSceneProfile, ask: SceneAsk): SceneRequest<Record<string, unknown>> {
  const references = ask.referenceUrls.filter(Boolean);
  if (references.length > (profile.reference.many ? MAX_REFERENCES : 1)) return { ok: false, code: "too_many_references" };
  const input: Record<string, unknown> = {
    [profile.prompt]: ask.prompt,
    [profile.aspect.field]: profile.aspect.value,
    [profile.format.field]: profile.format.value,
  };
  if (references.length) input[profile.reference.field] = profile.reference.many ? references : references[0];
  return { ok: true, value: input };
}

// --- Runware ---------------------------------------------------------------

/** "inputs" = inputs.referenceImages; "root" = referenceImages at the top of the task. */
export type RunwareSceneReference = "unset" | "inputs" | "root";

/** What the administrator states from the provider's documentation. */
export interface RunwareSceneConfig {
  /** A text description alone is enough; no picture is required. */
  textOnly: boolean;
  /** The documentation lists JPG as an output format. */
  jpg: boolean;
  reference: RunwareSceneReference;
  /** How many reference pictures one request may carry. */
  maxReferences: number | null;
  /** A 16:9 size from the model's size table, in pixels. */
  width: number | null;
  height: number | null;
}

/** v1 mapping of a starting-scene request onto one Runware picture model. */
export interface RunwareSceneProfile {
  v: 1;
  kind: "runware_scene";
  reference: { mode: "inputs" | "root"; max: number };
  size: { width: number; height: number };
  format: "JPG";
}

export const EMPTY_RUNWARE_SCENE_CONFIG: RunwareSceneConfig = {
  textOnly: false, jpg: false, reference: "unset", maxReferences: null, width: null, height: null,
};

export type RunwareSceneProblem =
  | "scene_text_only" | "scene_format" | "scene_reference" | "scene_reference_max" | "scene_size";

export type RunwareSceneResult =
  | { ok: true; profile: RunwareSceneProfile }
  | { ok: false; missing: RunwareSceneProblem };

const whole = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

/** Whether a stated size really is 16:9 (the provider's tables round to their grid). */
function isWide(width: number, height: number): boolean {
  const wanted = 16 / 9;
  return Math.abs(width / height - wanted) / wanted <= 0.03;
}

/**
 * Turns the administrator's statements into a profile, or names the first
 * thing that keeps the model a draft.
 */
export function runwareSceneProfile(raw: unknown): RunwareSceneResult {
  const config = (raw && typeof raw === "object" ? raw : {}) as Partial<RunwareSceneConfig>;
  if (config.textOnly !== true) return { ok: false, missing: "scene_text_only" };
  if (config.jpg !== true) return { ok: false, missing: "scene_format" };
  if (config.reference !== "inputs" && config.reference !== "root") return { ok: false, missing: "scene_reference" };
  if (!whole(config.maxReferences, 1, 16)) return { ok: false, missing: "scene_reference_max" };
  if (!whole(config.width, 256, 4096) || !whole(config.height, 256, 4096) || !isWide(config.width, config.height)) {
    return { ok: false, missing: "scene_size" };
  }
  return {
    ok: true,
    profile: {
      v: 1, kind: "runware_scene",
      reference: { mode: config.reference, max: config.maxReferences },
      size: { width: config.width, height: config.height },
      format: "JPG",
    },
  };
}

/** The form values behind a stored profile, so editing starts from what was saved. */
export function runwareSceneConfigOf(profile: RunwareSceneProfile): RunwareSceneConfig {
  return {
    textOnly: true, jpg: true, reference: profile.reference.mode, maxReferences: profile.reference.max,
    width: profile.size.width, height: profile.size.height,
  };
}

/**
 * The exact Runware task of one scene, built only from the stored profile.
 * Without a portrait no reference part is sent at all.
 */
export function runwareSceneTask(air: string, profile: RunwareSceneProfile, ask: SceneAsk, taskUUID: string): SceneRequest<Record<string, unknown>> {
  const references = ask.referenceUrls.filter(Boolean);
  if (references.length > profile.reference.max) return { ok: false, code: "too_many_references" };
  const task: Record<string, unknown> = {
    taskType: "imageInference",
    taskUUID,
    model: air,
    positivePrompt: ask.prompt,
    width: profile.size.width,
    height: profile.size.height,
    numberResults: 1,
    outputType: "URL",
    outputFormat: "JPG",
    deliveryMethod: "async",
    includeCost: true,
  };
  if (references.length) {
    if (profile.reference.mode === "inputs") task["inputs"] = { referenceImages: references };
    else task["referenceImages"] = references;
  }
  return { ok: true, value: task };
}

// --- shared ----------------------------------------------------------------

/**
 * Models the starting-scene function never accepts, whatever way they are
 * registered: the built-in Runware picture models that were ruled out for it.
 */
export function sceneModelExcluded(provider: string, model: string): boolean {
  return provider === "Runware" && isSceneExcludedModel(model);
}

/**
 * What is written to the scene's own record before a request leaves the
 * server: the provider, the model, its exact version where the provider has
 * one, and the adapter settings the request is built from.
 */
export interface SceneAdapterSnapshot {
  v: 1;
  provider: "Replicate" | "Runware";
  model: string;
  version: string | null;
  profile: ReplicateSceneProfile | RunwareSceneProfile;
}
