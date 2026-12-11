// What a registered image model is known to accept, and whether one studio
// request fits it. Client-safe. A fact comes only from the provider's own
// published input description or from sizes a Project Joy adapter already
// sends to that model; everything else is "unverified", never assumed.
import { GENERATION_ASPECTS, type GenerationAspect } from "./model";

export const GENERATION_FORMATS = ["png", "jpg", "webp"] as const;
export type GenerationFormat = (typeof GENERATION_FORMATS)[number];
/** "native" = no format is asked for; the model returns its own. */
export type RequestedFormat = GenerationFormat | "native";

export type Support = "supported" | "unsupported" | "unverified";

export interface ModelCapabilities {
  key: string;
  /** provider_schema = the provider's published inputs; project_adapter = sizes the product already uses; none = nothing recorded. */
  source: "provider_schema" | "project_adapter" | "none";
  aspects: Record<GenerationAspect, Support>;
  /** Exact pixel sizes sent for a shape, when the adapter sends pixels. */
  sizes: Partial<Record<GenerationAspect, { width: number; height: number }>>;
  /** False = the model takes no format option and returns its own format. */
  formatSelectable: boolean;
  formats: Record<GenerationFormat, Support>;
  /** The provider's own spelling of each selectable format. */
  formatValues: Partial<Record<GenerationFormat, string>>;
  /** Resolution options the provider publishes; null = none published. */
  resolutions: string[] | null;
  /** No registered metadata states that any model returns a transparent background. */
  nativeTransparency: "stated" | "not_stated";
}

export interface GenerationRequestShape { aspect: GenerationAspect; format: RequestedFormat; resolution: string | null }
export type RequestProblem = "aspect" | "format" | "format_fixed" | "resolution";

const RANK: Record<Support, number> = { supported: 0, unverified: 1, unsupported: 2 };
export const worstSupport = (states: Support[]): Support =>
  states.reduce<Support>((worst, s) => (RANK[s] > RANK[worst] ? s : worst), "supported");

/** Whether one request fits one model, and which parts do not (or are not confirmed). */
export function requestSupport(cap: ModelCapabilities, request: GenerationRequestShape): { state: Support; unsupported: RequestProblem[]; unverified: RequestProblem[] } {
  const parts: Array<[RequestProblem, Support]> = [["aspect", cap.aspects[request.aspect] ?? "unverified"]];
  if (request.format !== "native") {
    parts.push(cap.formatSelectable ? ["format", cap.formats[request.format]] : ["format_fixed", "unsupported"]);
  }
  if (request.resolution !== null) parts.push(["resolution", cap.resolutions?.includes(request.resolution) ? "supported" : "unsupported"]);
  return {
    state: worstSupport(parts.map(([, s]) => s)),
    unsupported: parts.filter(([, s]) => s === "unsupported").map(([p]) => p),
    unverified: parts.filter(([, s]) => s === "unverified").map(([p]) => p),
  };
}

const all = <K extends string>(keys: readonly K[], state: Support): Record<K, Support> =>
  Object.fromEntries(keys.map((k) => [k, state])) as Record<K, Support>;

/** A model about which nothing is recorded: every option is unconfirmed. */
export function unknownCapabilities(key: string): ModelCapabilities {
  return {
    key, source: "none", aspects: all(GENERATION_ASPECTS, "unverified"), sizes: {}, formatSelectable: true,
    formats: all(GENERATION_FORMATS, "unverified"), formatValues: {}, resolutions: null, nativeTransparency: "not_stated",
  };
}

type PublishedField = { enum?: Array<string | number> } | undefined;
const options = (field: PublishedField): string[] | null =>
  field && Array.isArray(field.enum) ? field.enum.map(String) : null;

/**
 * Capabilities of a Replicate model from the input description the provider
 * publishes (the stored catalog snapshot). `fields` null = no snapshot.
 */
export function replicateCapabilities(key: string, fields: Record<string, PublishedField> | null): ModelCapabilities {
  // An empty description means its details were never loaded — that proves nothing.
  if (!fields || Object.keys(fields).length === 0) return unknownCapabilities(key);
  const ratios = options(fields["aspect_ratio"]);
  const formats = options(fields["output_format"]);
  const spelled: Partial<Record<GenerationFormat, string>> = {};
  if (formats) {
    for (const format of GENERATION_FORMATS) {
      const value = formats.find((v) => v.toLowerCase() === format || (format === "jpg" && v.toLowerCase() === "jpeg"));
      if (value) spelled[format] = value;
    }
  }
  const resolutions = (options(fields["resolution"]) ?? []).filter((v) => v !== "match_input_image");
  return {
    key, source: "provider_schema",
    // Without a published list of shapes the existing request cannot ask for one.
    aspects: Object.fromEntries(GENERATION_ASPECTS.map((a) => [a, ratios?.includes(a) ? "supported" : "unsupported"])) as Record<GenerationAspect, Support>,
    sizes: {},
    formatSelectable: formats !== null,
    formats: Object.fromEntries(GENERATION_FORMATS.map((f) => [f, spelled[f] ? "supported" : "unsupported"])) as Record<GenerationFormat, Support>,
    formatValues: spelled,
    resolutions: resolutions.length ? resolutions : null,
    nativeTransparency: "not_stated",
  };
}

type Size = { width: number; height: number };

/**
 * Capabilities of a Runware model. `own` = sizes a Project Joy adapter already
 * sends to this exact model; `ownOnly` = the model accepts only its own sizes,
 * so a shape without a recorded size cannot be requested. `general` = the size
 * table used for models without their own sizes. Runware publishes no
 * per-model input description, so nothing else can be confirmed.
 */
export function runwareCapabilities(key: string, input: { own: Partial<Record<GenerationAspect, Size>>; ownOnly: boolean; general: Record<GenerationAspect, Size>; generalConfirmed: boolean }): ModelCapabilities {
  const aspects = {} as Record<GenerationAspect, Support>;
  const sizes: Partial<Record<GenerationAspect, Size>> = {};
  for (const aspect of GENERATION_ASPECTS) {
    const own = input.own[aspect];
    if (own) { aspects[aspect] = "supported"; sizes[aspect] = own; continue; }
    if (input.ownOnly) { aspects[aspect] = "unsupported"; continue; }
    aspects[aspect] = input.generalConfirmed ? "supported" : "unverified";
    sizes[aspect] = input.general[aspect];
  }
  const known = Object.keys(input.own).length > 0 || input.generalConfirmed;
  return {
    key, source: known ? "project_adapter" : "none", aspects, sizes, formatSelectable: true,
    // JPG is what every Project Joy picture request to Runware asks for today; the other two are provider options not yet used here.
    formats: { jpg: "supported", png: "unverified", webp: "unverified" },
    formatValues: { jpg: "JPG", png: "PNG", webp: "WEBP" },
    resolutions: null, nativeTransparency: "not_stated",
  };
}
