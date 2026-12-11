// Task-aware choice of a generator for one studio picture. Client-safe and
// pure: the studio shows the proposal with it and the server recomputes the
// same proposal before any provider is contacted. Nothing is guessed from a
// model's name, no paid request classifies a task, and a model whose required
// capability is not confirmed is never treated as compatible.
import { GENERATION_ASPECTS, type GenerationAspect, type GenerationType, type GeneratorCandidate } from "./model";
import type { ModelCapabilities, RequestedFormat, Support } from "./capabilities";

export const GENERATION_TASKS = ["background", "element", "frame", "set"] as const;
export type GenerationTask = (typeof GENERATION_TASKS)[number];
export const QUALITY_PREFERENCES = ["economy", "balanced", "best"] as const;
export type QualityPreference = (typeof QUALITY_PREFERENCES)[number];
export const SIZE_PREFERENCES = ["standard", "large", "largest"] as const;
export type SizePreference = (typeof SIZE_PREFERENCES)[number];
/** none = an opaque picture is wanted; native = the model itself must return transparency; local = a plain background is generated and removed afterwards in the studio editor. */
export const TRANSPARENCY_CHOICES = ["none", "native", "local"] as const;
export type TransparencyChoice = (typeof TRANSPARENCY_CHOICES)[number];
export const FORMAT_CHOICES = ["auto", "png", "jpg", "webp"] as const;
export type FormatChoice = (typeof FORMAT_CHOICES)[number];
export type AspectChoice = GenerationAspect | "auto";
/** Allowed difference between the returned picture's proportions and the requested ones. */
export const ASPECT_TOLERANCE = 0.03;
export const SET_MIN = 2;
export const SET_MAX = 4;

/** What the administrator chose. `transparency` null = not answered yet. */
export interface TaskInput {
  task: GenerationTask;
  aspect: AspectChoice;
  format: FormatChoice;
  transparency: TransparencyChoice | null;
  size: SizePreference;
  quality: QualityPreference;
  /** Pictures in one request; more than one only for a set. */
  count: number;
}

/** The technical profile of one request. The explicit choices are authoritative; defaults fill only what was left on "auto". */
export interface TaskRequirements {
  task: GenerationTask;
  purpose: "site_background" | "library_decoration";
  generationType: GenerationType;
  imageType: "full_frame" | "isolated_object";
  aspect: GenerationAspect;
  /** Formats in order of preference; a model must confirm one of them. */
  formatOrder: RequestedFormat[];
  /** True when the administrator named the format: the returned file must have it. */
  formatMandatory: boolean;
  transparency: TransparencyChoice;
  /** The returned file itself must carry transparency. */
  alphaMandatory: boolean;
  /** The administrator accepted removing a plain background in the studio editor afterwards. */
  localProcessing: boolean;
  size: SizePreference;
  quality: QualityPreference;
  count: number;
}

const DEFAULT_ASPECT: Record<GenerationTask, GenerationAspect> = { background: "16:9", element: "1:1", frame: "1:1", set: "1:1" };
const TASK_TYPE: Record<GenerationTask, GenerationType> = { background: "background", element: "decoration", frame: "frame", set: "decoration" };

/**
 * Builds the requirements, or names the one question that must be answered
 * first because it decides which models can serve the request.
 */
export function taskRequirements(input: TaskInput): { requirements: TaskRequirements } | { clarify: "transparency" | "format" } {
  const background = input.task === "background";
  // A website background is opaque by definition; for every decoration the administrator decides.
  const transparency: TransparencyChoice | null = background ? "none" : input.transparency;
  if (transparency === null) return { clarify: "transparency" };
  // JPG has no transparency: the two explicit choices contradict each other.
  if (transparency === "native" && input.format === "jpg") return { clarify: "format" };
  const formatOrder: RequestedFormat[] = input.format !== "auto" ? [input.format]
    : background ? ["jpg", "webp", "png", "native"]
    : transparency === "native" ? ["png", "webp"]
    // Lossless first, so the edges survive a later background removal.
    : ["png", "webp", "native", "jpg"];
  const count = input.task === "set" ? Math.min(SET_MAX, Math.max(SET_MIN, Math.round(input.count))) : 1;
  return {
    requirements: {
      task: input.task, purpose: background ? "site_background" : "library_decoration", generationType: TASK_TYPE[input.task],
      imageType: background ? "full_frame" : "isolated_object",
      aspect: input.aspect === "auto" ? DEFAULT_ASPECT[input.task] : input.aspect,
      formatOrder, formatMandatory: input.format !== "auto",
      transparency, alphaMandatory: transparency === "native", localProcessing: transparency === "local",
      size: input.size, quality: input.quality, count,
    },
  };
}

/** One model with the exact, model-valid parameters it would receive. */
export interface EnginePlan {
  key: string;
  label: string;
  provider: string;
  costUsd: number | null;
  assigned: GeneratorCandidate["assigned"];
  aspect: GenerationAspect;
  /** Exact pixels, when the adapter sends pixels for this model. */
  size: { width: number; height: number } | null;
  format: RequestedFormat;
  resolution: string | null;
  /** The asked output size is not offered by this model; its default would be used instead. */
  sizeSubstituted: boolean;
  /** Some part of the request is not confirmed for this model (manual choice only). */
  unverified: ExclusionPart[];
}
export type ExclusionPart = "aspect" | "format";
export type ExclusionReason = "out_of_service" | "restricted" | "not_assigned" | "transparency" | "aspect" | "format" | "unverified";
export interface Exclusion { key: string; label: string; reason: ExclusionReason; parts: ExclusionPart[] }

export type PlanBlocker =
  /** No image model is registered for website design. */
  | "no_models"
  /** Transparency from the model itself was asked, and no registered model states it. */
  | "transparency_unavailable"
  /** No model confirms every mandatory part of the request. */
  | "no_compatible"
  /** Manual choice: the chosen model does not accept the request. */
  | "manual_incompatible"
  /** Manual choice: parts are unconfirmed and were not accepted. */
  | "manual_unverified";

export interface GenerationPlan {
  requirements: TaskRequirements;
  primary: EnginePlan | null;
  /** Compatible models that may take the job only after a confirmed refusal of the one before. */
  fallbacks: EnginePlan[];
  excluded: Exclusion[];
  blocker: PlanBlocker | null;
  /** The primary would use its default output size instead of the asked one; needs explicit acceptance. */
  needsAcceptance: boolean;
  /** Other proportions at least one usable model confirms. */
  alternativeAspects: GenerationAspect[];
  /** Estimated provider cost of the whole request; null = no reliable price is recorded. */
  estimateUsd: number | null;
}

const formatState = (cap: ModelCapabilities, format: RequestedFormat): Support =>
  format === "native" ? "supported" : cap.formatSelectable ? cap.formats[format] : "unsupported";

/** Megapixels a published resolution option stands for ("2K", "1 MP"); null = not a size this code can compare. */
export function megapixels(option: string): number | null {
  const k = /^(\d+(?:\.\d+)?)\s*k$/i.exec(option.trim());
  if (k) return Number(k[1]) ** 2;
  const mp = /^(\d+(?:\.\d+)?)\s*mp$/i.exec(option.trim());
  return mp ? Number(mp[1]) : null;
}
const rankedResolutions = (cap: ModelCapabilities): Array<{ option: string; mp: number }> =>
  (cap.resolutions ?? []).map((option) => ({ option, mp: megapixels(option) }))
    .filter((r): r is { option: string; mp: number } => r.mp !== null).sort((a, b) => a.mp - b.mp);

function resolutionFor(cap: ModelCapabilities, size: SizePreference): { resolution: string | null; substituted: boolean } {
  if (size === "standard") return { resolution: null, substituted: false };
  const ranked = rankedResolutions(cap);
  const pick = size === "largest" ? ranked[ranked.length - 1] : ranked[Math.min(1, ranked.length - 1)];
  return pick ? { resolution: pick.option, substituted: false } : { resolution: null, substituted: true };
}

type Verdict = { state: "eligible" | "unverified"; plan: EnginePlan } | { state: "excluded"; exclusion: Exclusion };

function evaluate(req: TaskRequirements, c: GeneratorCandidate, mayUseUnassigned: boolean): Verdict {
  const out = (reason: ExclusionReason, parts: ExclusionPart[] = []): Verdict => ({ state: "excluded", exclusion: { key: c.key, label: c.label, reason, parts } });
  if (!c.inService) return out("out_of_service");
  if (c.restricted) return out("restricted");
  if (c.assigned === null && !mayUseUnassigned) return out("not_assigned");
  const cap = c.capabilities;
  if (req.alphaMandatory && cap.nativeTransparency !== "stated") return out("transparency");
  const aspect = cap.aspects[req.aspect] ?? "unverified";
  if (aspect === "unsupported") return out("aspect", ["aspect"]);
  let format: { format: RequestedFormat; state: Support } | null = null;
  for (const candidate of req.formatOrder) {
    const state = formatState(cap, candidate);
    if (state === "supported") { format = { format: candidate, state }; break; }
    if (state === "unverified" && !format) format = { format: candidate, state };
  }
  if (!format) return out("format", ["format"]);
  const unverified: ExclusionPart[] = [...(aspect === "unverified" ? ["aspect" as const] : []), ...(format.state === "unverified" ? ["format" as const] : [])];
  const { resolution, substituted } = resolutionFor(cap, req.size);
  const plan: EnginePlan = {
    key: c.key, label: c.label, provider: c.provider, costUsd: c.costUsd, assigned: c.assigned, aspect: req.aspect,
    size: cap.sizes[req.aspect] ?? null, format: format.format, resolution, sizeSubstituted: substituted, unverified,
  };
  return { state: unverified.length ? "unverified" : "eligible", plan };
}

const ASSIGNED_RANK: Record<string, number> = { primary: 0, reserve: 1, backup: 2 };
const place = (c: { assigned: GeneratorCandidate["assigned"] }): number => (c.assigned ? ASSIGNED_RANK[c.assigned] ?? 3 : 3);

/**
 * Order among compatible models only.
 *  economy  — the lowest recorded price first; a model without a recorded price comes last.
 *  balanced — the order of the central configuration (main, reserves, failure reserve), then price.
 *  best     — the largest output size the provider publishes first. The registry holds no quality
 *             rating, so "best" never means more than that.
 */
function rank(quality: QualityPreference, plans: EnginePlan[], candidates: GeneratorCandidate[]): EnginePlan[] {
  const index = (p: EnginePlan) => candidates.findIndex((c) => c.key === p.key);
  const price = (p: EnginePlan) => p.costUsd ?? Number.POSITIVE_INFINITY;
  const largest = (p: EnginePlan) => {
    const cap = candidates.find((c) => c.key === p.key)?.capabilities;
    const ranked = cap ? rankedResolutions(cap) : [];
    return ranked[ranked.length - 1]?.mp ?? 0;
  };
  return [...plans].sort((a, b) =>
    quality === "economy" ? price(a) - price(b) || place(a) - place(b) || index(a) - index(b)
    : quality === "best" ? largest(b) - largest(a) || place(a) - place(b) || index(a) - index(b)
    : place(a) - place(b) || price(a) - price(b) || index(a) - index(b));
}

export interface PlanOptions {
  /** The caller holds the central permission that assigns models, so a registered model outside the saved routing may be proposed. */
  mayUseUnassigned: boolean;
  /** Manual choice of one model; null = automatic. */
  manualKey: string | null;
  /** Manual choice only: the administrator accepted the unconfirmed parts. */
  acceptUnverified: boolean;
}

export const MAX_FALLBACKS = 2;

export function planGeneration(requirements: TaskRequirements, candidates: GeneratorCandidate[], options: PlanOptions): GenerationPlan {
  const verdicts = candidates.map((c) => evaluate(requirements, c, options.mayUseUnassigned));
  const eligible = rank(requirements.quality, verdicts.flatMap((v) => (v.state === "eligible" ? [v.plan] : [])), candidates);
  const excluded: Exclusion[] = verdicts.flatMap((v) =>
    v.state === "excluded" ? [v.exclusion]
    : v.state === "unverified" ? [{ key: v.plan.key, label: v.plan.label, reason: "unverified" as const, parts: v.plan.unverified }]
    : []);
  const usable = candidates.filter((c) => c.inService && !c.restricted && (c.assigned !== null || options.mayUseUnassigned));
  const alternativeAspects = GENERATION_ASPECTS.filter((a) => a !== requirements.aspect && usable.some((c) => c.capabilities.aspects[a] === "supported"));
  const base = { requirements, excluded, alternativeAspects };
  const done = (primary: EnginePlan | null, fallbacks: EnginePlan[], blocker: PlanBlocker | null): GenerationPlan => ({
    ...base, primary, fallbacks, blocker, needsAcceptance: Boolean(primary?.sizeSubstituted),
    estimateUsd: primary && primary.costUsd !== null ? primary.costUsd * requirements.count : null,
  });
  if (!candidates.length) return done(null, [], "no_models");

  if (options.manualKey !== null) {
    const chosen = verdicts.find((v) => (v.state === "excluded" ? v.exclusion.key : v.plan.key) === options.manualKey);
    if (!chosen || chosen.state === "excluded") return done(null, [], "manual_incompatible");
    if (chosen.state === "unverified" && !options.acceptUnverified) return done(null, [], "manual_unverified");
    // A manually chosen model is used alone: nothing else was chosen by the administrator.
    return done(chosen.plan, [], null);
  }

  const primary = eligible[0] ?? null;
  if (!primary) {
    const transparency = requirements.alphaMandatory && !usable.some((c) => c.capabilities.nativeTransparency === "stated");
    return done(null, [], transparency ? "transparency_unavailable" : "no_compatible");
  }
  return done(primary, eligible.slice(1, 1 + MAX_FALLBACKS), null);
}

export type ResultProblem = "format" | "aspect" | "alpha";

/** Technical check of the file a model really returned. Says nothing about how the picture looks. */
export function validateResult(
  expected: { aspect: GenerationAspect; format: RequestedFormat; formatMandatory: boolean; alphaMandatory: boolean },
  actual: { type: "png" | "webp" | "jpeg"; width: number; height: number; hasAlpha: boolean },
): ResultProblem[] {
  const problems: ResultProblem[] = [];
  const got = actual.type === "jpeg" ? "jpg" : actual.type;
  if (expected.formatMandatory && expected.format !== "native" && got !== expected.format) problems.push("format");
  const [w, h] = expected.aspect.split(":").map(Number);
  const wanted = (w ?? 1) / (h ?? 1);
  if (Math.abs(actual.width / actual.height - wanted) / wanted > ASPECT_TOLERANCE) problems.push("aspect");
  // A file without an alpha channel cannot be transparent, whatever its format.
  if (expected.alphaMandatory && !actual.hasAlpha) problems.push("alpha");
  return problems;
}
