// ---------------------------------------------------------------------------
// Provider model catalog (client-safe: no keys, no network calls).
//
// A catalog row is what a provider's own API says about a model. It is never a
// registration and never an activation: compatibility is decided here from
// that metadata plus the adapters that really exist (custom.ts contracts).
// ---------------------------------------------------------------------------

import { contractFor, type CustomCapability, type CustomProvider } from "./custom";
import type { RunwareMusicProfile } from "./runware-music";
import type { RunwareSpeechProfile } from "./runware-speech";
import type { RunwareVideoProfile } from "./runware-video";
import { deriveReplicateFinalMapping, finalModelExcluded, type ReplicateFinalProfile, type RunwareFinalProfile } from "./final-video";
import { deriveReplicateSceneProfile, sceneModelExcluded, type ReplicateSceneProfile, type RunwareSceneProfile } from "./scene-image";

/** How the centre learns about one provider's models. */
export type DiscoveryKind =
  /** The provider lists its models through an official API. */
  | "listing"
  /** Only a name search exists; nothing can be listed completely. */
  | "search"
  /** One fixed service, not a set of models. */
  | "fixed"
  /** Our own deployment; there is no model catalog at all. */
  | "infrastructure";

export interface ProviderInfo {
  id: string;
  discovery: DiscoveryKind;
  /** Name of the server credential (never its value). */
  credential: string;
  /** Capabilities the existing integration really uses. */
  uses: string[];
  /** True when models of this provider can be registered in the centre. */
  registrable: boolean;
}

/** Every AI provider the product code actually calls. */
export const PROVIDERS: ProviderInfo[] = [
  { id: "Replicate", discovery: "listing", credential: "REPLICATE_API_TOKEN", uses: ["image", "text", "transcription", "animation", "scene_image", "final_video", "music"], registrable: true },
  { id: "Runware", discovery: "search", credential: "RUNWARE_API_KEY", uses: ["image", "text", "transcription", "animation", "scene_image", "final_video", "speech", "music"], registrable: true },
  { id: "Lovable AI", discovery: "listing", credential: "LOVABLE_API_KEY", uses: ["text", "transcription"], registrable: true },
  { id: "ElevenLabs", discovery: "listing", credential: "ELEVENLABS_API_KEY", uses: ["speech", "voices", "book_music"], registrable: true },
  { id: "DeepL", discovery: "fixed", credential: "DEEPL_API_KEY", uses: ["translation"], registrable: false },
  { id: "RunPod", discovery: "infrastructure", credential: "RUNPOD_API_KEY", uses: ["video_assembly"], registrable: false },
];

export const CATALOG_PROVIDERS = ["Replicate", "Runware", "Lovable AI", "ElevenLabs"] as const;
export type CatalogProvider = (typeof CATALOG_PROVIDERS)[number];

/** What one Project Joy function needs from a model. */
export const FUNCTION_CAPABILITY: Record<string, CustomCapability> = {
  "greeting_cards.image": "image",
  "live_cards.start_image": "image",
  "memory_book.cover": "image",
  "memory_book.leaf_design": "image",
  "site_design.image": "image",
  "greeting_cards.prompt_translation": "text",
  "greeting_cards.greeting_text": "text",
  "personal_video.greeting_text": "text",
  "personal_video.greeting_shorten": "text",
  "shared_music.lyrics": "text",
  "customer_support.assistant": "text",
  "translation.catalog_text": "text",
  "live_cards.animation": "animation",
  "personal_video.start_scene": "scene_image",
  "personal_video.final_video": "final_video",
  "personal_video.voice": "speech",
  "personal_video.transcription": "transcription",
  "shared_music.composition": "music",
};

export interface InputField {
  type?: string;
  format?: string;
  enum?: Array<string | number>;
  min?: number;
  max?: number;
  /** Longest text the provider states for a string input. */
  maxLength?: number;
  maxItems?: number;
  minItems?: number;
  itemFormat?: string;
  default?: string | number | boolean | null;
  required?: boolean;
}

/** Limits and identifiers a provider states about a model. */
export interface CatalogLimits {
  /** Replicate: the version the stored input description belongs to. */
  version?: string;
  /** Lovable AI: the request interfaces the model is offered on. */
  surfaces?: string[];
  creditMultiplier?: number;
  maxCharacters?: number;
  languages?: number;
  architecture?: string;
}

export interface CatalogModel {
  provider: CatalogProvider;
  model: string;
  name: string;
  description: string | null;
  /** Capabilities the provider's own metadata states; empty = not stated. */
  capabilities: string[];
  capabilitySource: string | null;
  /** Summary of the provider's input schema, when it publishes one. */
  inputFields: Record<string, InputField> | null;
  outputKind: string | null;
  limits: CatalogLimits | null;
  /** Published provider price; null = the provider API publishes none. */
  pricing: { amount: number; unit: string; source: string } | null;
  origin: "listing" | "search";
  providerStatus: "listed" | "not_listed" | "deprecated" | "retired";
  providerStatusNote: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface CatalogSyncState {
  provider: CatalogProvider;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  baselineAt: string | null;
  lastError: string | null;
  modelCount: number;
}

/** Older than this, a snapshot is shown as stale. */
export const STALE_AFTER_HOURS = 72;

export function isStale(state: CatalogSyncState | undefined, now = Date.now()): boolean {
  if (!state?.lastSuccessAt) return true;
  return now - Date.parse(state.lastSuccessAt) > STALE_AFTER_HOURS * 3_600_000;
}

/** Found after the provider's first complete snapshot, within the last 30 days. */
export function isNewlyDiscovered(model: CatalogModel, state: CatalogSyncState | undefined, now = Date.now()): boolean {
  if (!state?.baselineAt) return false;
  const seen = Date.parse(model.firstSeenAt);
  return seen > Date.parse(state.baselineAt) + 60_000 && now - seen < 30 * 86_400_000;
}

// --- adapter profiles ------------------------------------------------------

/** Animation lengths Live Cards offers unless the environment overrides them. */
export const DEFAULT_ANIMATION_DURATIONS = [3, 4, 5, 6, 7];

/** v1 mapping of the Live Cards animation request onto a Replicate model's inputs. */
export interface ReplicateVideoProfile {
  v: 1;
  kind: "replicate_video";
  /** Exact model version the mapping was derived from. */
  version: string;
  image: string;
  prompt: string;
  duration: string;
  durations: { min: number; max: number } | { values: number[] };
  resolution?: { field: string; value: string };
  aspect?: { field: string; values: string[] };
  /** Boolean input that switches the model's own sound off. */
  mute?: string;
}

export interface ElevenLabsSpeechProfile {
  v: 1;
  kind: "elevenlabs_speech";
  /** The studio's published character-rate multiplier, when it states one. */
  creditMultiplier: number | null;
}

/**
 * v1 mapping of a shared music request onto a Replicate model's inputs. Every
 * name and limit comes from the input description the provider publishes for
 * that exact version; an input the description does not state is never sent.
 */
export interface ReplicateMusicProfile {
  v: 1;
  kind: "replicate_music";
  /** Exact model version the mapping was derived from; that version is the one run. */
  version: string;
  prompt: string;
  promptMax?: number;
  /** Text input for song lyrics; absent = the model takes no lyrics. */
  lyrics?: { field: string; required: boolean; max?: number };
  /** Boolean input that asks for music without vocals. */
  instrumental?: string;
  /** Boolean input that lets the model write the lyrics itself. */
  autoLyrics?: string;
  duration?: { field: string; unit: "s" | "ms"; rule: { min: number; max: number } | { values: number[] } };
  /** Output-format input and its provider-stated MP3 value. */
  format: { field: string; value: string };
  output: "uri" | "uri_list";
}

export type AdapterProfile =
  | ReplicateVideoProfile | ElevenLabsSpeechProfile | ReplicateMusicProfile | RunwareMusicProfile | RunwareVideoProfile
  | ReplicateSceneProfile | RunwareSceneProfile | ReplicateFinalProfile | RunwareFinalProfile | RunwareSpeechProfile;

const IMAGE_INPUTS = ["first_frame", "first_frame_image", "start_image", "image", "input_image", "image_url"];
const DURATION_INPUTS = ["duration", "seconds", "num_seconds"];
const MUTE_INPUTS = ["generate_audio", "enable_audio", "with_audio", "audio"];

function isNumeric(field: InputField): boolean {
  return field.type === "integer" || field.type === "number";
}

/** Whether a declared duration input accepts one length. */
export function durationAccepted(rule: ReplicateVideoProfile["durations"], seconds: number): boolean {
  return "values" in rule ? rule.values.includes(seconds) : seconds >= rule.min && seconds <= rule.max;
}

export type ProfileResult =
  | { ok: true; profile: ReplicateVideoProfile }
  | { ok: false; missing: "details_not_loaded" | "source_image" | "prompt_input" | "duration_mapping" | "duration_range" | "output_format" };

/**
 * Builds the animation mapping strictly from the provider's published input
 * schema. Nothing is guessed from the model's name; when the schema does not
 * state a needed input or limit, no profile is produced.
 */
export function deriveReplicateVideoProfile(model: CatalogModel, offered: number[] = DEFAULT_ANIMATION_DURATIONS): ProfileResult {
  const fields = model.inputFields;
  const version = model.limits?.version ?? "";
  if (!fields || !version) return { ok: false, missing: "details_not_loaded" };
  if (model.outputKind !== "uri" && model.outputKind !== "uri_list") return { ok: false, missing: "output_format" };
  const image = IMAGE_INPUTS.find((name) => fields[name]?.type === "string");
  if (!image) return { ok: false, missing: "source_image" };
  if (fields["prompt"]?.type !== "string") return { ok: false, missing: "prompt_input" };
  const duration = DURATION_INPUTS.find((name) => fields[name] && isNumeric(fields[name]!));
  if (!duration) return { ok: false, missing: "duration_mapping" };
  const rule = fields[duration]!;
  let durations: ReplicateVideoProfile["durations"];
  if (rule.enum?.length) {
    const values = rule.enum.filter((v): v is number => typeof v === "number");
    durations = { values };
  } else if (typeof rule.min === "number" && typeof rule.max === "number") {
    durations = { min: rule.min, max: rule.max };
  } else {
    return { ok: false, missing: "duration_range" };
  }
  if (!offered.every((seconds) => durationAccepted(durations, seconds))) return { ok: false, missing: "duration_range" };

  const profile: ReplicateVideoProfile = { v: 1, kind: "replicate_video", version, image, prompt: "prompt", duration, durations };
  const resolution = fields["resolution"];
  if (resolution?.enum?.includes("720p")) profile.resolution = { field: "resolution", value: "720p" };
  const aspect = fields["aspect_ratio"];
  if (aspect?.enum?.length) profile.aspect = { field: "aspect_ratio", values: aspect.enum.map(String) };
  const mute = MUTE_INPUTS.find((name) => fields[name]?.type === "boolean");
  if (mute) profile.mute = mute;
  return { ok: true, profile };
}

// --- music profile ---------------------------------------------------------

const INSTRUMENTAL_INPUTS = ["is_instrumental", "instrumental", "force_instrumental", "make_instrumental"];
const AUTO_LYRICS_INPUTS = ["lyrics_optimizer", "auto_lyrics", "generate_lyrics"];
const FORMAT_INPUTS = ["output_format", "audio_format", "format"];
const MUSIC_DURATION_INPUTS: Array<[string, "s" | "ms"]> = [
  ["duration", "s"], ["duration_seconds", "s"], ["seconds", "s"], ["seconds_total", "s"], ["length_seconds", "s"],
  ["music_length_ms", "ms"], ["duration_ms", "ms"],
];

export type MusicProfileResult =
  | { ok: true; profile: ReplicateMusicProfile }
  | { ok: false; missing: "details_not_loaded" | "prompt_input" | "audio_output" | "audio_format" | "music_duration_range" | "required_input" };

/**
 * Builds the music mapping strictly from the provider's published input
 * schema. Nothing is taken from the model's name. No profile is produced when
 * the schema lacks a text prompt, does not offer MP3 (the only format the
 * shared music storage and delivery accept), or requires an input the shared
 * music request cannot fill.
 */
export function deriveReplicateMusicProfile(model: CatalogModel): MusicProfileResult {
  const fields = model.inputFields;
  const version = model.limits?.version ?? "";
  if (!fields || !version) return { ok: false, missing: "details_not_loaded" };
  if (model.outputKind !== "uri" && model.outputKind !== "uri_list") return { ok: false, missing: "audio_output" };
  const prompt = fields["prompt"];
  if (prompt?.type !== "string" || prompt.enum?.length) return { ok: false, missing: "prompt_input" };

  const formatField = FORMAT_INPUTS.find((name) => fields[name]?.enum?.length);
  const formats = formatField ? (fields[formatField]!.enum ?? []).filter((v): v is string => typeof v === "string") : [];
  const mp3 = formats.find((v) => v.toLowerCase() === "mp3") ?? formats.find((v) => v.toLowerCase().startsWith("mp3"));
  if (!formatField || !mp3) return { ok: false, missing: "audio_format" };

  const profile: ReplicateMusicProfile = {
    v: 1, kind: "replicate_music", version, prompt: "prompt",
    format: { field: formatField, value: mp3 }, output: model.outputKind,
  };
  if (typeof prompt.maxLength === "number" && prompt.maxLength > 0) profile.promptMax = prompt.maxLength;
  const mapped = new Set<string>(["prompt", formatField]);

  const lyrics = fields["lyrics"];
  if (lyrics?.type === "string" && !lyrics.enum?.length) {
    profile.lyrics = {
      field: "lyrics", required: lyrics.required === true,
      ...(typeof lyrics.maxLength === "number" && lyrics.maxLength > 0 ? { max: lyrics.maxLength } : {}),
    };
    mapped.add("lyrics");
  }
  const instrumental = INSTRUMENTAL_INPUTS.find((name) => fields[name]?.type === "boolean");
  if (instrumental) { profile.instrumental = instrumental; mapped.add(instrumental); }
  const autoLyrics = AUTO_LYRICS_INPUTS.find((name) => fields[name]?.type === "boolean");
  if (autoLyrics && profile.lyrics) { profile.autoLyrics = autoLyrics; mapped.add(autoLyrics); }

  const duration = MUSIC_DURATION_INPUTS.find(([name]) => fields[name] && isNumeric(fields[name]!));
  if (duration) {
    const [name, unit] = duration;
    const rule = fields[name]!;
    const values = (rule.enum ?? []).filter((v): v is number => typeof v === "number" && v > 0);
    if (values.length) profile.duration = { field: name, unit, rule: { values } };
    else if (typeof rule.min === "number" && typeof rule.max === "number" && rule.max >= rule.min && rule.max > 0) {
      profile.duration = { field: name, unit, rule: { min: rule.min, max: rule.max } };
    } else if (rule.required) return { ok: false, missing: "music_duration_range" };
    if (profile.duration) mapped.add(name);
  }
  // A required input the shared request cannot fill would need invented values.
  for (const [name, field] of Object.entries(fields)) {
    if (field.required && !mapped.has(name)) return { ok: false, missing: "required_input" };
  }
  return { ok: true, profile };
}

/** What a stored music profile lets the model do — read from the profile only. */
export function musicProfileCapabilities(profile: ReplicateMusicProfile) {
  const vocal = Boolean(profile.lyrics);
  // With a switch the model is told directly; a prompt-only model is asked in the description.
  const instrumental: "switch" | "prompt" | null = profile.instrumental ? "switch" : !profile.lyrics ? "prompt" : null;
  return { vocal, instrumental, automaticLyrics: Boolean(profile.autoLyrics), lyricsRequired: profile.lyrics?.required === true };
}

// --- compatibility ---------------------------------------------------------

export type Compatibility = "ready" | "needs_adapter" | "unavailable" | "unverified";

export interface Assessment {
  state: Compatibility;
  /** Translation key suffix naming the exact reason. */
  reason: string;
  capability: CustomCapability;
}

/** Catalog capability names that can serve a function capability. */
const SERVES: Record<CustomCapability, string[]> = {
  image: ["image"],
  text: ["text"],
  transcription: ["transcription"],
  scene_image: ["image_edit"],
  animation: ["animation"],
  final_video: ["talking_video"],
  speech: ["speech"],
  music: ["music"],
};

const NO_ADAPTER_REASON: Record<CustomCapability, string> = {
  image: "image_output_format",
  text: "function_format",
  transcription: "function_format",
  scene_image: "reference_images",
  animation: "video_size_mapping",
  final_video: "audio_and_callback",
  speech: "voice_configuration",
  music: "audio_contract",
};

/**
 * Compatibility of one catalog model with one Project Joy function, or null
 * when the model cannot serve that function at all (it is then not listed).
 * "ready" means the request/response shape is covered by an existing adapter —
 * never that a paid generation was run.
 */
export function assess(model: CatalogModel, functionId: string, offered?: number[]): Assessment | null {
  const capability = FUNCTION_CAPABILITY[functionId];
  if (!capability) return null;
  if (model.capabilities.length === 0) {
    return { state: model.providerStatus === "retired" ? "unavailable" : "unverified", reason: "no_capability_metadata", capability };
  }
  if (!model.capabilities.some((c) => SERVES[capability].includes(c))) return null;
  if (model.providerStatus === "deprecated" || model.providerStatus === "retired") {
    return { state: "unavailable", reason: model.providerStatus, capability };
  }
  // A model ruled out for start scenes stays ruled out, however it is found.
  if (capability === "scene_image" && sceneModelExcluded(model.provider, model.model)) {
    return { state: "unavailable", reason: "scene_excluded", capability };
  }
  // The same holds for the final film.
  if (capability === "final_video" && finalModelExcluded(model.provider, model.model)) {
    return { state: "unavailable", reason: "final_excluded", capability };
  }
  const contract = contractFor(model.provider as CustomProvider, capability);
  if (!contract) return { state: "needs_adapter", reason: NO_ADAPTER_REASON[capability], capability };
  if (!contract.functions.includes(functionId)) return { state: "needs_adapter", reason: "function_format", capability };
  if (contract.id === "lovable_text") {
    const surfaces = model.limits?.surfaces ?? [];
    if (!surfaces.includes("chat-completions")) return { state: "needs_adapter", reason: "chat_surface", capability };
  }
  if (contract.profile === "replicate_video") {
    const derived = deriveReplicateVideoProfile(model, offered);
    if (!derived.ok) {
      return { state: derived.missing === "details_not_loaded" ? "unverified" : "needs_adapter", reason: derived.missing, capability };
    }
  }
  if (contract.profile === "replicate_music") {
    const derived = deriveReplicateMusicProfile(model);
    if (!derived.ok) {
      return { state: derived.missing === "details_not_loaded" ? "unverified" : "needs_adapter", reason: derived.missing, capability };
    }
  }
  if (contract.profile === "replicate_scene") {
    const derived = deriveReplicateSceneProfile(model);
    if (!derived.ok) {
      return { state: derived.missing === "details_not_loaded" ? "unverified" : "needs_adapter", reason: derived.missing, capability };
    }
  }
  if (contract.profile === "replicate_final") {
    const derived = deriveReplicateFinalMapping(model);
    if (!derived.ok) {
      return { state: derived.missing === "details_not_loaded" ? "unverified" : "needs_adapter", reason: derived.missing, capability };
    }
  }
  // No description proves that a model keeps the supplied sound or which route it serves:
  // a final-film model runs only after a Super Admin states that from its documentation.
  if (contract.profile === "replicate_final" || contract.profile === "runware_final") {
    return { state: "unverified", reason: "final_video_setup", capability };
  }
  // A Runware speech model runs only after a Super Admin states how it receives the chosen voice.
  if (contract.profile === "runware_speech") return { state: "unverified", reason: "runware_speech_setup", capability };
  // A Runware start-scene model runs only from settings entered from its documentation.
  if (contract.profile === "runware_scene") return { state: "unverified", reason: "runware_scene_setup", capability };
  // Runware publishes no input description of a music model: it runs only
  // after a Super Admin enters its settings from the documentation.
  if (contract.profile === "runware_music") return { state: "unverified", reason: "runware_music_setup", capability };
  // The same holds for a Runware animation model: lengths, picture size and
  // the sound switch are entered from its documentation before it can run.
  if (contract.profile === "runware_video") return { state: "unverified", reason: "runware_video_setup", capability };
  return { state: "ready", reason: model.providerStatus === "not_listed" ? "not_in_last_listing" : "adapter_exists", capability };
}

const STATE_ORDER: Record<Compatibility, number> = { ready: 0, unverified: 1, needs_adapter: 2, unavailable: 3 };

export interface CatalogEntry { model: CatalogModel; assessment: Assessment }

/**
 * Models that can serve one function, best first. Models whose provider states
 * no capability appear only for a search, so the list never turns into an
 * unfiltered dump of a provider's catalog.
 */
export function entriesFor(models: CatalogModel[], functionId: string, provider: string | null, search: string): CatalogEntry[] {
  const needle = search.trim().toLowerCase();
  const out: CatalogEntry[] = [];
  for (const model of models) {
    if (provider && model.provider !== provider) continue;
    if (needle && !`${model.model} ${model.name}`.toLowerCase().includes(needle)) continue;
    const assessment = assess(model, functionId);
    if (!assessment) continue;
    if (assessment.reason === "no_capability_metadata" && !needle) continue;
    out.push({ model, assessment });
  }
  return out.sort((a, b) =>
    STATE_ORDER[a.assessment.state] - STATE_ORDER[b.assessment.state] || a.model.model.localeCompare(b.model.model));
}
