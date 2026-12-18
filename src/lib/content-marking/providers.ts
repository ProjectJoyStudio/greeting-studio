// Provider marking: what each provider or model says it embeds, and how an inspected file compares.
// A statement here is an expectation only. Nothing is trusted until the server inspected the file.
// No request is sent from this file and no provider setting is read or changed.
import type { CredentialsInspection } from "./c2pa";
import type { FileFormat } from "./formats";
import type { ExistingMarks } from "./model";

export type LayerExpectation = "expected" | "not_possible" | "none" | "unknown";

export interface ProviderMarkingProfile {
  provider: string;
  model: string | null;
  // How marking is switched on at the provider.
  activation: "workspace_setting" | "built_in" | "none_declared";
  credentials: LayerExpectation;
  watermark: LayerExpectation;
  watermarkScheme: string | null;
  // Whether a public detector for that watermark exists at all (none runs on this server).
  publicDetector: boolean;
  // Request parameters that switch marking on for this model. Only names the model supports are sent.
  params: Readonly<Record<string, string | number | boolean>>;
  // The provider delivers the file even when its marking failed.
  failsOpen: boolean;
  // A valid manifest that lists no watermark means the file has none.
  manifestListsWatermark: boolean;
}

const NONE: Omit<ProviderMarkingProfile, "provider" | "model"> = {
  activation: "none_declared", credentials: "unknown", watermark: "unknown", watermarkScheme: null,
  publicDetector: false, params: {}, failsOpen: true, manifestListsWatermark: false,
};

// Runware "Content Marking" (https://runware.ai/docs/models-api/content-marking, read 2026-12-18):
// a workspace setting, off by default, with no request parameter. When on, every output gets a
// Runware-signed C2PA manifest and an invisible watermark, as far as the format can hold them.
// If marking fails the file is still delivered unmarked, so every file is inspected.
function runwareProfile(model: string | null, format: FileFormat): ProviderMarkingProfile {
  const layers = (credentials: LayerExpectation, watermark: LayerExpectation, scheme: string | null, publicDetector = false) => ({
    provider: "Runware", model, activation: "workspace_setting" as const, credentials, watermark, watermarkScheme: scheme,
    publicDetector, params: {}, failsOpen: true, manifestListsWatermark: true,
  });
  switch (format) {
    case "jpeg": case "png": case "webp": return layers("expected", "expected", "com.adobe.trustmark.Q", true);
    case "svg": return layers("expected", "not_possible", null);
    case "mp4": case "mov": return layers("expected", "expected", "PixelSeal");
    case "webm": return layers("not_possible", "expected", "PixelSeal");
    case "wav": case "mp3": case "flac": return layers("expected", "expected", "AudioSeal");
    case "ogg": return layers("not_possible", "expected", "AudioSeal");
    default: return { ...NONE, provider: "Runware", model, activation: "workspace_setting" };
  }
}

// Replicate has no platform-wide marking: it depends on the model. Listed here is only what a
// model's maker states publicly; a model that is not listed declares nothing. No configured
// model has a request parameter for marking, so `params` is empty for all of them.
const REPLICATE_MODELS: readonly { match: RegExp; set: Partial<ProviderMarkingProfile> }[] = [
  // OpenAI states that images from its image models carry C2PA metadata.
  { match: /^openai\/gpt-image/, set: { activation: "built_in", credentials: "expected", watermark: "none" } },
  // Google states that its image and video models embed SynthID; it has no public detector.
  { match: /^google\/(nano-banana|imagen|veo)/, set: { activation: "built_in", watermark: "expected", watermarkScheme: "SynthID" } },
];

export function providerMarkingProfile(provider: string | null, model: string | null, format: FileFormat): ProviderMarkingProfile {
  if (provider === "Runware") return runwareProfile(model, format);
  if (provider === "Replicate" && model) {
    const known = REPLICATE_MODELS.find((m) => m.match.test(model));
    return { ...NONE, provider, model, ...(known?.set ?? {}) };
  }
  return { ...NONE, provider: provider ?? "unknown", model };
}

// The marking parameters to add to a generation request: only those the selected model accepts.
// `supportedInputs` are the input names from the model's own published schema.
export function markingRequestParams(profile: ProviderMarkingProfile, supportedInputs: readonly string[]): Record<string, string | number | boolean> {
  return Object.fromEntries(Object.entries(profile.params).filter(([name]) => supportedInputs.includes(name)));
}

//  verified     — found and checked by this server
//  attested     — a valid signed manifest says it is there; this server could not detect it itself
//  missing      — not there
//  incomplete / invalid — found, but parts are missing / it does not match the file or its signature
//  unverifiable — cannot be checked here
//  not_possible — this format cannot hold it
export type LayerState = "verified" | "attested" | "missing" | "incomplete" | "invalid" | "unverifiable" | "not_possible";
export type ProviderMarkState = "complete" | "partial" | "missing" | "unverifiable";

export interface ProviderAssessment {
  state: ProviderMarkState;
  credentials: LayerState;
  watermark: LayerState;
  // Machine-readable markings that still have to come from Project Joy's own engines.
  route: ("watermark" | "credentials")[];
  // What may be stored as existing markings: verified ones count, the rest are only claims.
  existing: ExistingMarks;
}

export function assessProviderMarking(profile: ProviderMarkingProfile, credentials: CredentialsInspection): ProviderAssessment {
  const c: LayerState = credentials.state === "valid" ? "verified"
    : credentials.state === "missing" && profile.credentials === "not_possible" ? "not_possible" : credentials.state;

  let w: LayerState;
  if (profile.watermark === "not_possible") w = "not_possible";
  else if (credentials.state === "valid" && credentials.softBindings.length > 0) w = "attested";
  else if (credentials.state === "valid" && profile.manifestListsWatermark) w = "missing";
  else if (profile.watermark === "none") w = "missing";
  else w = "unverifiable";

  const layers = [c, w].filter((l) => l !== "not_possible");
  const state: ProviderMarkState = layers.length > 0 && layers.every((l) => l === "verified") ? "complete"
    : layers.some((l) => l === "verified") ? "partial"
      : layers.some((l) => l === "unverifiable" || l === "attested") ? "unverifiable" : "missing";

  const existing: ExistingMarks = {};
  if (c === "verified") existing.credentials = { status: "verified", by: "provider", indicatesAi: credentials.indicatesAi };
  else if (c === "unverifiable") existing.credentials = { status: "claimed", by: "provider" };
  if (w === "attested") existing.watermark = { status: "claimed", by: "provider", indicatesAi: true };

  const route: ("watermark" | "credentials")[] = [];
  // No detector runs here, so a watermark is never verified: it always goes to the independent engines.
  if (w !== "not_possible") route.push("watermark");
  if (c !== "verified" && c !== "not_possible") route.push("credentials");
  return { state, credentials: c, watermark: w, route, existing };
}
