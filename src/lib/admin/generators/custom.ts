// ---------------------------------------------------------------------------
// Administrator-added models (client-safe: no keys, no network calls).
//
// A model entered in Admin → Generators is only usable when it speaks one of
// the request/response contracts below — each contract names a provider
// adapter that already exists in the product and takes the model identifier
// as a parameter. Anything else can be kept as a disabled draft only.
// ---------------------------------------------------------------------------

import type { AdapterProfile } from "./catalog";
import {
  GENERATOR_FEATURES,
  type CheckKind,
  type GeneratorDef,
  type GeneratorFeatureDef,
  type GeneratorFunctionDef,
} from "./registry";

export const CUSTOM_PROVIDERS = ["Replicate", "Runware", "Lovable AI", "ElevenLabs"] as const;
export type CustomProvider = (typeof CUSTOM_PROVIDERS)[number];

export const CUSTOM_CAPABILITIES = [
  "image",
  "text",
  "transcription",
  "scene_image",
  "animation",
  "final_video",
  "speech",
  "music",
] as const;
export type CustomCapability = (typeof CUSTOM_CAPABILITIES)[number];

export interface GeneratorContract {
  id: string;
  provider: CustomProvider;
  capability: CustomCapability;
  check: CheckKind;
  credential: string;
  /** Functions whose adapter can run a model of this contract. */
  functions: string[];
  /**
   * Set when the adapter needs a profile derived from the provider's own
   * metadata (catalog.ts); a bare model ID is then not enough to run it.
   */
  profile?: "replicate_video" | "elevenlabs_speech" | "replicate_music" | "runware_music" | "runware_video" | "replicate_scene" | "runware_scene" | "replicate_final" | "runware_final" | "runware_speech";
}

const IMAGE_FUNCTIONS = [
  "greeting_cards.image",
  "live_cards.start_image",
  "memory_book.cover",
  "memory_book.leaf_design",
  "site_design.image",
];
const TEXT_FUNCTIONS = [
  "greeting_cards.prompt_translation",
  "greeting_cards.greeting_text",
  "personal_video.greeting_text",
  "personal_video.greeting_shorten",
  "shared_music.lyrics",
  "customer_support.assistant",
];

export const GENERATOR_CONTRACTS: GeneratorContract[] = [
  { id: "replicate_image", provider: "Replicate", capability: "image", check: "replicate", credential: "REPLICATE_API_TOKEN", functions: IMAGE_FUNCTIONS },
  { id: "runware_image", provider: "Runware", capability: "image", check: "runware", credential: "RUNWARE_API_KEY", functions: IMAGE_FUNCTIONS },
  { id: "lovable_text", provider: "Lovable AI", capability: "text", check: "lovable_chat", credential: "LOVABLE_API_KEY", functions: TEXT_FUNCTIONS },
  { id: "replicate_text", provider: "Replicate", capability: "text", check: "replicate", credential: "REPLICATE_API_TOKEN", functions: TEXT_FUNCTIONS },
  { id: "runware_text", provider: "Runware", capability: "text", check: "runware", credential: "RUNWARE_API_KEY", functions: [...TEXT_FUNCTIONS, "translation.catalog_text"] },
  { id: "lovable_transcribe", provider: "Lovable AI", capability: "transcription", check: "lovable_transcribe", credential: "LOVABLE_API_KEY", functions: ["personal_video.transcription"] },
  { id: "replicate_transcribe", provider: "Replicate", capability: "transcription", check: "replicate", credential: "REPLICATE_API_TOKEN", functions: ["personal_video.transcription"] },
  // Live Cards animation: the request is mapped from the model's published
  // input schema, so it runs only with a stored profile of that exact version.
  { id: "replicate_video", provider: "Replicate", capability: "animation", check: "replicate", credential: "REPLICATE_API_TOKEN", functions: ["live_cards.animation"], profile: "replicate_video" },
  // Stock (non-cloned) ElevenLabs voices spoken with another ElevenLabs model.
  { id: "elevenlabs_speech", provider: "ElevenLabs", capability: "speech", check: "elevenlabs", credential: "ELEVENLABS_API_KEY", functions: ["personal_video.voice"], profile: "elevenlabs_speech" },
  // Shared music: runs only from a stored profile of the model's exact version
  // (prompt, lyrics, length and MP3 output as the provider publishes them).
  { id: "replicate_music", provider: "Replicate", capability: "music", check: "replicate", credential: "REPLICATE_API_TOKEN", functions: ["shared_music.composition"], profile: "replicate_music" },
  // Shared music on Runware: runs only from a stored profile a Super Admin
  // entered from the model's documentation (Runware publishes no input schema).
  { id: "runware_music", provider: "Runware", capability: "music", check: "runware", credential: "RUNWARE_API_KEY", functions: ["shared_music.composition"], profile: "runware_music" },
  // Live Cards animation on Runware: runs only from a stored profile a Super
  // Admin entered from the model's documentation (lengths, picture size, sound switch).
  { id: "runware_video", provider: "Runware", capability: "animation", check: "runware", credential: "RUNWARE_API_KEY", functions: ["live_cards.animation"], profile: "runware_video" },
  // Personal Video starting scene: the request is mapped from the model's
  // published input schema, so it runs only with a stored profile of that exact version.
  { id: "replicate_scene", provider: "Replicate", capability: "scene_image", check: "replicate", credential: "REPLICATE_API_TOKEN", functions: ["personal_video.start_scene"], profile: "replicate_scene" },
  // The same on Runware: runs only from a stored profile a Super Admin entered
  // from the model's documentation (reference pictures, 16:9 size, JPG output).
  { id: "runware_scene", provider: "Runware", capability: "scene_image", check: "runware", credential: "RUNWARE_API_KEY", functions: ["personal_video.start_scene"], profile: "runware_scene" },
  // Personal Video final film: the prepared greeting sound is the film's
  // soundtrack. Replicate maps the request from the published input schema of
  // one exact version; Runware from settings a Super Admin entered. Both also
  // need the Super Admin's statements about the sound, the route and its length.
  { id: "replicate_final", provider: "Replicate", capability: "final_video", check: "replicate", credential: "REPLICATE_API_TOKEN", functions: ["personal_video.final_video"], profile: "replicate_final" },
  { id: "runware_final", provider: "Runware", capability: "final_video", check: "runware", credential: "RUNWARE_API_KEY", functions: ["personal_video.final_video"], profile: "runware_final" },
  // Personal Video voice on Runware: runs only from a stored profile a Super
  // Admin entered from the model's documentation (how the chosen voice is
  // named, language, pace, MP3). The chosen voice is never exchanged.
  { id: "runware_speech", provider: "Runware", capability: "speech", check: "runware", credential: "RUNWARE_API_KEY", functions: ["personal_video.voice"], profile: "runware_speech" },
  { id: "runware_transcribe", provider: "Runware", capability: "transcription", check: "runware", credential: "RUNWARE_API_KEY", functions: ["personal_video.transcription"] },
];

/** Providers a draft of a capability without a dynamic adapter may name. */
export const DRAFT_PROVIDERS: Record<CustomCapability, CustomProvider[]> = {
  image: [],
  text: [],
  transcription: [],
  scene_image: [],
  animation: [],
  final_video: [],
  speech: [],
  music: ["Replicate", "Runware"],
};

export function contractFor(provider: string, capability: string): GeneratorContract | null {
  return GENERATOR_CONTRACTS.find((c) => c.provider === provider && c.capability === capability) ?? null;
}

export function findContract(id: string | null | undefined): GeneratorContract | null {
  return id ? (GENERATOR_CONTRACTS.find((c) => c.id === id) ?? null) : null;
}

export function providersFor(capability: CustomCapability): CustomProvider[] {
  const live = GENERATOR_CONTRACTS.filter((c) => c.capability === capability).map((c) => c.provider);
  return [...new Set([...live, ...DRAFT_PROVIDERS[capability]])];
}

export interface CustomGeneratorRecord {
  key: string;
  provider: CustomProvider;
  /** The identifier exactly as the provider accepts it. */
  model: string;
  displayName: string;
  capability: CustomCapability;
  /** null = no adapter can run it; kept as a disabled draft. */
  contract: string | null;
  functions: string[];
  /** Explicit Super Admin activation for new customer jobs. */
  active: boolean;
  retired: boolean;
  /** Discontinued by the provider and taken out of operation; a name for past orders only. */
  removed?: boolean;
  removedNote?: string | null;
  /** Provider cost of one generation in US dollars, when the owner knows it. */
  costUsd: number | null;
  /** Where the description came from. */
  source: "manual" | "catalog";
  /** Versioned adapter profile, for contracts that need one. */
  profile: AdapterProfile | null;
}

const REPLICATE_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,100}$/;
const RUNWARE_AIR = /^[A-Za-z0-9][A-Za-z0-9_-]{0,60}:[A-Za-z0-9][A-Za-z0-9_.-]{0,80}@[A-Za-z0-9][A-Za-z0-9_.-]{0,60}$/;
const GATEWAY_ID = /^[a-z0-9][a-z0-9-]{0,40}\/[A-Za-z0-9][A-Za-z0-9_.:-]{0,100}$/;
const PLAIN_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{1,100}$/;

/**
 * Syntax only. An identifier is never a URL and never leaves the provider's
 * fixed API host, so it cannot redirect a server request elsewhere.
 */
export function modelIdProblem(provider: string, model: string): string | null {
  const id = model.trim();
  if (!id || id.length > 200 || id.includes("..") || /[\s?#%\\]/.test(id) || id.includes("//")) return "model_id_invalid";
  const rule = provider === "Replicate" ? REPLICATE_ID
    : provider === "Runware" ? RUNWARE_AIR
    : provider === "Lovable AI" ? GATEWAY_ID
    : provider === "ElevenLabs" ? PLAIN_ID : null;
  if (!rule) return "provider_unsupported";
  return rule.test(id) ? null : "model_id_invalid";
}

/** Functions this model is really offered to: assigned AND runnable by its adapter. */
export function servedFunctions(record: CustomGeneratorRecord): string[] {
  const contract = findContract(record.contract);
  if (!contract || record.retired) return [];
  if (contract.profile && record.profile?.kind !== contract.profile) return [];
  return record.functions.filter((id) => contract.functions.includes(id));
}

export function customDef(record: CustomGeneratorRecord): GeneratorDef {
  const contract = findContract(record.contract);
  return {
    key: record.key,
    provider: record.provider,
    model: record.model,
    check: contract?.check ?? "none",
    credential: contract?.credential ?? null,
    defaultEnabled: false,
  };
}

/** The built-in registry plus the administrator-added candidates. */
export function featuresWith(custom: CustomGeneratorRecord[]): GeneratorFeatureDef[] {
  if (!custom.length) return GENERATOR_FEATURES;
  return GENERATOR_FEATURES.map((feature) => ({
    ...feature,
    functions: feature.functions.map((fn) => {
      const extra = custom.filter((r) => servedFunctions(r).includes(fn.id)).map(customDef);
      return extra.length ? { ...fn, candidates: [...fn.candidates, ...extra] } : fn;
    }),
  }));
}

export function functionsWith(custom: CustomGeneratorRecord[]): GeneratorFunctionDef[] {
  return featuresWith(custom).flatMap((f) => f.functions);
}

export type ListedGenerator = GeneratorDef & { usedBy: string[]; custom?: CustomGeneratorRecord };

/** Every distinct engine, built-in and added, with the functions it serves. */
export function generatorsWith(custom: CustomGeneratorRecord[]): ListedGenerator[] {
  const map = new Map<string, ListedGenerator>();
  for (const fn of functionsWith(custom)) {
    for (const gen of fn.candidates) {
      const existing = map.get(gen.key);
      if (existing) existing.usedBy.push(fn.id);
      else map.set(gen.key, { ...gen, usedBy: [fn.id] });
    }
  }
  for (const record of custom) {
    const listed = map.get(record.key);
    if (listed) listed.custom = record;
    else map.set(record.key, { ...customDef(record), usedBy: [], custom: record });
  }
  return [...map.values()];
}
