// ---------------------------------------------------------------------------
// Added final-film models of Personal Video Greetings (client-safe: no keys,
// no network calls).
//
// The final film is made from the approved 16:9 starting scene and the
// prepared greeting sound (the spoken greeting, padded with silence to the
// chosen 5–15 seconds). The prepared sound IS the film's soundtrack: a model
// that cannot carry it is never used. Two routes exist — one speaking main
// character, and a scene animated under a voice-over; a talking-face model
// serves only the first.
//
// An added model runs only from a stored profile:
//   • Replicate — the request mapping is derived from the input description
//     the provider publishes for one exact version (that version is run);
//   • Runware — the request parts are stated by a Super Admin from the
//     model's documentation, with fixed choices only.
// What no description can prove — that the supplied sound is kept, which
// route the model serves and how long a sound it accepts — is stated by the
// Super Admin for both providers. Nothing is taken from a model's name.
// ---------------------------------------------------------------------------

import { isFinalVideoExcludedModel } from "@/lib/runware/catalog";
import type { CatalogModel, InputField } from "./catalog";
import { RUNWARE_VIDEO_RESOLUTIONS, type RunwareVideoResolution } from "./runware-video";

/** The film lengths the product sells, in whole seconds. */
export const FINAL_MIN_SECONDS = 5;
export const FINAL_MAX_SECONDS = 15;

/** "avatar" = animates one speaking face; "scene" = animates the whole picture under the sound. */
export type FinalSpeaker = "avatar" | "scene";

/** What the administrator states from the provider's documentation. */
export interface FinalVideoConfig {
  /** The supplied sound is the soundtrack of the finished film. */
  keepsAudio: boolean;
  speaker: FinalSpeaker | "unset";
  /** Longest sound the model accepts, in seconds. */
  maxAudioSeconds: number | null;
  // --- Runware only: the request parts the adapter may send -----------------
  /** One starting picture (the first frame) plus the sound are enough. */
  firstFrame: boolean;
  mp4: boolean;
  /** "audio" = the film is as long as the sound; "seconds" = a length is sent. */
  duration: "unset" | "audio" | "seconds";
  durationMin: number | null;
  durationMax: number | null;
  size: "unset" | "picture" | "resolution" | "dimensions";
  resolution: RunwareVideoResolution | null;
  /** A 16:9 size from the model's size table, in pixels. */
  width: number | null;
  height: number | null;
}

export const EMPTY_FINAL_VIDEO_CONFIG: FinalVideoConfig = {
  keepsAudio: false, speaker: "unset", maxAudioSeconds: null,
  firstFrame: false, mp4: false, duration: "unset", durationMin: null, durationMax: null,
  size: "unset", resolution: null, width: null, height: null,
};

type Seconds = { min: number; max: number } | { values: number[] };

/** v1 mapping of a final-film request onto a Replicate model's inputs. */
export interface ReplicateFinalProfile {
  v: 1;
  kind: "replicate_final";
  /** Exact model version the mapping was derived from; that version is the one run. */
  version: string;
  image: string;
  audio: string;
  /** Text input for the scene control; absent = the model takes none. */
  prompt?: string;
  /** Length input; absent = the film is as long as the sound. */
  duration?: { field: string; rule: Seconds };
  resolution?: { field: string; value: string };
  aspect?: { field: string; value: string };
  output: "uri" | "uri_list";
  speaker: FinalSpeaker;
  maxAudioSeconds: number;
}

/** v1 mapping of a final-film request onto one Runware video model. */
export interface RunwareFinalProfile {
  v: 1;
  kind: "runware_final";
  speaker: FinalSpeaker;
  maxAudioSeconds: number;
  duration: { mode: "audio" } | { mode: "seconds"; min: number; max: number };
  size:
    | { mode: "picture" }
    | { mode: "resolution"; value: RunwareVideoResolution }
    | { mode: "dimensions"; width: number; height: number };
  format: "MP4";
}

export type FinalStatementProblem = "final_audio" | "final_speaker" | "final_audio_length";
export type RunwareFinalProblem = FinalStatementProblem | "final_input" | "final_format" | "final_duration" | "final_size";
export type ReplicateFinalProblem =
  | "details_not_loaded" | "final_output" | "final_image" | "final_audio_input" | "final_duration_cover"
  | "final_ratio" | "final_required_input";

const whole = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

function accepts(rule: Seconds, seconds: number): boolean {
  return "values" in rule ? rule.values.includes(seconds) : seconds >= rule.min && seconds <= rule.max;
}

/** Whether a length rule takes every whole length the product sells. */
function coversProduct(rule: Seconds): boolean {
  for (let seconds = FINAL_MIN_SECONDS; seconds <= FINAL_MAX_SECONDS; seconds += 1) {
    if (!accepts(rule, seconds)) return false;
  }
  return true;
}

type Statements = { ok: true; speaker: FinalSpeaker; maxAudioSeconds: number } | { ok: false; missing: FinalStatementProblem };

/** The three statements both providers need; the first missing one is named. */
export function finalStatements(raw: unknown): Statements {
  const config = (raw && typeof raw === "object" ? raw : {}) as Partial<FinalVideoConfig>;
  if (config.keepsAudio !== true) return { ok: false, missing: "final_audio" };
  if (config.speaker !== "avatar" && config.speaker !== "scene") return { ok: false, missing: "final_speaker" };
  // A model that cannot take the longest film the product sells is not usable.
  if (!whole(config.maxAudioSeconds, FINAL_MAX_SECONDS, 600)) return { ok: false, missing: "final_audio_length" };
  return { ok: true, speaker: config.speaker, maxAudioSeconds: config.maxAudioSeconds };
}

// --- Replicate -------------------------------------------------------------

const IMAGE_INPUTS = ["image", "first_frame", "first_frame_image", "start_image", "input_image", "image_url"];
const AUDIO_INPUTS = ["audio", "audio_file", "audio_url", "input_audio", "driving_audio"];
const DURATION_INPUTS = ["duration", "seconds", "num_seconds"];

const isText = (field: InputField | undefined) => field?.type === "string" && !field.enum?.length;
const isNumeric = (field: InputField | undefined) => field?.type === "integer" || field?.type === "number";

export type ReplicateFinalMapping = Omit<ReplicateFinalProfile, "speaker" | "maxAudioSeconds">;

/**
 * Builds the final-film mapping strictly from the provider's published input
 * schema. No mapping is produced when the schema lacks a starting-picture or a
 * sound input, states a length input that does not take every sold length,
 * states a shape input without 16:9, or requires an input the film request
 * cannot fill. A switch for the model's own sound is never sent: switching it
 * off could silence the greeting.
 */
export function deriveReplicateFinalMapping(model: CatalogModel):
  | { ok: true; mapping: ReplicateFinalMapping } | { ok: false; missing: ReplicateFinalProblem } {
  const fields = model.inputFields;
  const version = model.limits?.version ?? "";
  if (!fields || !version) return { ok: false, missing: "details_not_loaded" };
  if (model.outputKind !== "uri" && model.outputKind !== "uri_list") return { ok: false, missing: "final_output" };
  const image = IMAGE_INPUTS.find((name) => isText(fields[name]));
  if (!image) return { ok: false, missing: "final_image" };
  const audio = AUDIO_INPUTS.find((name) => isText(fields[name]));
  if (!audio) return { ok: false, missing: "final_audio_input" };

  const mapping: ReplicateFinalMapping = { v: 1, kind: "replicate_final", version, image, audio, output: model.outputKind };
  const mapped = new Set<string>([image, audio]);
  if (isText(fields["prompt"])) { mapping.prompt = "prompt"; mapped.add("prompt"); }

  const duration = DURATION_INPUTS.find((name) => isNumeric(fields[name]));
  if (duration) {
    const stated = fields[duration]!;
    const values = (stated.enum ?? []).filter((v): v is number => typeof v === "number");
    const rule: Seconds | null = values.length ? { values }
      : typeof stated.min === "number" && typeof stated.max === "number" ? { min: stated.min, max: stated.max } : null;
    // A stated length that cannot follow the sound would cut the greeting or the film.
    if (!rule || !coversProduct(rule)) return { ok: false, missing: "final_duration_cover" };
    mapping.duration = { field: duration, rule };
    mapped.add(duration);
  }
  const aspect = fields["aspect_ratio"];
  if (aspect?.enum?.length) {
    if (!aspect.enum.includes("16:9")) return { ok: false, missing: "final_ratio" };
    mapping.aspect = { field: "aspect_ratio", value: "16:9" };
    mapped.add("aspect_ratio");
  }
  if (fields["resolution"]?.enum?.includes("720p")) {
    mapping.resolution = { field: "resolution", value: "720p" };
    mapped.add("resolution");
  }
  // A required input the film request cannot fill would need invented values.
  for (const [name, field] of Object.entries(fields)) {
    if (field.required && !mapped.has(name)) return { ok: false, missing: "final_required_input" };
  }
  return { ok: true, mapping };
}

export function replicateFinalProfile(model: CatalogModel, raw: unknown):
  | { ok: true; profile: ReplicateFinalProfile } | { ok: false; missing: ReplicateFinalProblem | FinalStatementProblem; stated: boolean } {
  const derived = deriveReplicateFinalMapping(model);
  if (!derived.ok) return { ok: false, missing: derived.missing, stated: false };
  const statements = finalStatements(raw);
  if (!statements.ok) return { ok: false, missing: statements.missing, stated: true };
  return { ok: true, profile: { ...derived.mapping, speaker: statements.speaker, maxAudioSeconds: statements.maxAudioSeconds } };
}

// --- Runware ---------------------------------------------------------------

/**
 * Turns the administrator's statements into a profile, or names the first
 * thing that keeps the model a draft.
 */
export function runwareFinalProfile(raw: unknown):
  | { ok: true; profile: RunwareFinalProfile } | { ok: false; missing: RunwareFinalProblem } {
  const config = (raw && typeof raw === "object" ? raw : {}) as Partial<FinalVideoConfig>;
  if (config.firstFrame !== true) return { ok: false, missing: "final_input" };
  const statements = finalStatements(config);
  if (!statements.ok) return statements;
  if (config.mp4 !== true) return { ok: false, missing: "final_format" };

  let duration: RunwareFinalProfile["duration"];
  if (config.duration === "audio") duration = { mode: "audio" };
  else if (config.duration === "seconds") {
    const min = config.durationMin;
    const max = config.durationMax;
    if (!whole(min, 1, 600) || !whole(max, 1, 600) || !coversProduct({ min, max })) return { ok: false, missing: "final_duration" };
    duration = { mode: "seconds", min, max };
  } else return { ok: false, missing: "final_duration" };

  let size: RunwareFinalProfile["size"];
  if (config.size === "picture") size = { mode: "picture" };
  else if (config.size === "resolution") {
    const value = RUNWARE_VIDEO_RESOLUTIONS.find((item) => item === config.resolution);
    if (!value) return { ok: false, missing: "final_size" };
    size = { mode: "resolution", value };
  } else if (config.size === "dimensions") {
    const { width, height } = config;
    const wide = whole(width, 128, 4096) && whole(height, 128, 4096) && Math.abs(width / height - 16 / 9) / (16 / 9) <= 0.03;
    if (!wide) return { ok: false, missing: "final_size" };
    size = { mode: "dimensions", width: width as number, height: height as number };
  } else return { ok: false, missing: "final_size" };

  return { ok: true, profile: { v: 1, kind: "runware_final", speaker: statements.speaker, maxAudioSeconds: statements.maxAudioSeconds, duration, size, format: "MP4" } };
}

/** The form values behind a stored profile, so editing starts from what was saved. */
export function finalVideoConfigOf(profile: ReplicateFinalProfile | RunwareFinalProfile): FinalVideoConfig {
  const base = { ...EMPTY_FINAL_VIDEO_CONFIG, keepsAudio: true, speaker: profile.speaker, maxAudioSeconds: profile.maxAudioSeconds };
  if (profile.kind === "replicate_final") return base;
  return {
    ...base, firstFrame: true, mp4: true,
    duration: profile.duration.mode,
    durationMin: profile.duration.mode === "seconds" ? profile.duration.min : null,
    durationMax: profile.duration.mode === "seconds" ? profile.duration.max : null,
    size: profile.size.mode,
    resolution: profile.size.mode === "resolution" ? profile.size.value : null,
    width: profile.size.mode === "dimensions" ? profile.size.width : null,
    height: profile.size.mode === "dimensions" ? profile.size.height : null,
  };
}

// --- requests --------------------------------------------------------------

export interface FinalAsk {
  imageUrl: string;
  audioUrl: string;
  prompt: string;
  /** Whole seconds of the prepared sound, rounded up. */
  seconds: number;
}

export type FinalRequest = { ok: true; value: Record<string, unknown> } | { ok: false; code: "unsupported_duration" };

/** Whether a stored profile takes a sound of this length; checked before anything is sent. */
export function finalLengthAccepted(profile: ReplicateFinalProfile | RunwareFinalProfile, seconds: number): boolean {
  if (seconds > profile.maxAudioSeconds) return false;
  if (profile.kind === "replicate_final") return !profile.duration || accepts(profile.duration.rule, seconds);
  return profile.duration.mode === "audio" || (seconds >= profile.duration.min && seconds <= profile.duration.max);
}

/** The exact Replicate input of one film, built only from the stored profile. */
export function replicateFinalInput(profile: ReplicateFinalProfile, ask: FinalAsk): FinalRequest {
  if (!finalLengthAccepted(profile, ask.seconds)) return { ok: false, code: "unsupported_duration" };
  const input: Record<string, unknown> = { [profile.image]: ask.imageUrl, [profile.audio]: ask.audioUrl };
  if (profile.prompt) input[profile.prompt] = ask.prompt;
  if (profile.duration) input[profile.duration.field] = ask.seconds;
  if (profile.aspect) input[profile.aspect.field] = profile.aspect.value;
  if (profile.resolution) input[profile.resolution.field] = profile.resolution.value;
  return { ok: true, value: input };
}

/**
 * The exact Runware task of one film, built only from the stored profile. The
 * prepared sound always travels in inputs.audio, and no sound switch is sent.
 */
export function runwareFinalTask(air: string, profile: RunwareFinalProfile, ask: FinalAsk, taskUUID: string): FinalRequest {
  if (!finalLengthAccepted(profile, ask.seconds)) return { ok: false, code: "unsupported_duration" };
  const task: Record<string, unknown> = {
    taskType: "videoInference",
    taskUUID,
    model: air,
    positivePrompt: ask.prompt,
    inputs: { frameImages: [ask.imageUrl], audio: ask.audioUrl },
    numberResults: 1,
    outputType: "URL",
    outputFormat: "MP4",
    deliveryMethod: "async",
    includeCost: true,
  };
  if (profile.duration.mode === "seconds") task["duration"] = ask.seconds;
  if (profile.size.mode === "resolution") task["resolution"] = profile.size.value;
  if (profile.size.mode === "dimensions") {
    task["width"] = profile.size.width;
    task["height"] = profile.size.height;
  }
  return { ok: true, value: task };
}

// --- shared ----------------------------------------------------------------

/**
 * Models the final film never accepts, whatever way they are registered: the
 * built-in Runware video models that were ruled out for it.
 */
export function finalModelExcluded(provider: string, model: string): boolean {
  return provider === "Runware" && isFinalVideoExcludedModel(model);
}

/**
 * What is written to the film's own record before a request leaves the
 * server. Model and setting names only — never a key, an address of a
 * customer's file or any customer data.
 */
export interface FinalAdapterSnapshot {
  v: 1;
  provider: "Replicate" | "Runware";
  model: string;
  version: string | null;
  profile: ReplicateFinalProfile | RunwareFinalProfile;
}
