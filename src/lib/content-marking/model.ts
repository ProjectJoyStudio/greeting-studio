// Centralized AI content marking, stage 1 (order 28): the shared vocabulary and the decision engine.
// Pure rules, no database and no provider: every product and every later integration asks here.
// A change to a rule changes MARKING_RULE_VERSION, so each stored decision names the rules it used.

export const MARKING_RULE_VERSION = "2026-12-19.1";

export const ORIGINS = ["ai_generated", "ai_modified", "standard_edit", "user_original", "mixed", "unknown"] as const;
export type Origin = (typeof ORIGINS)[number];

export const MEDIA = ["image", "video", "audio", "text", "other"] as const;
export type Media = (typeof MEDIA)[number];

export const MARKING_PRODUCTS = ["create_card", "live_card", "pvg", "memory_book", "music", "gift_card", "site_design", "other"] as const;
export type MarkingProduct = (typeof MARKING_PRODUCTS)[number];

// What the server did. The origin is derived only from these recorded operations, never from how a file looks.
//  ai_generate   — a generator produced the content (sources = the items it was given, if any)
//  ai_modify     — AI substantially changed existing content
//  standard_edit — cropping, trimming, text, layout, colour or other editing without substantial AI change
//  user_content  — content from the customer; `established` only when its human origin is proven
//                  (recorded or typed in the app, or verified capture credentials). A plain upload is not.
//  compose       — several items combined into one (a card, a page, a film)
//  export        — the same content written out again; never changes the origin
export const OPERATIONS = ["ai_generate", "ai_modify", "standard_edit", "user_content", "compose", "export"] as const;
export type OperationKind = (typeof OPERATIONS)[number];

export interface OriginState {
  origin: Origin;
  // AI involvement is established, its exact classification is not.
  uncertain: boolean;
}

export interface ProvenanceOperation {
  kind: OperationKind;
  // States of the items this operation used. An item without a record counts as unknown.
  sources?: readonly OriginState[];
  // user_content only.
  established?: boolean;
}

export const UNKNOWN_ORIGIN: OriginState = { origin: "unknown", uncertain: false };

export const aiInvolved = (origin: Origin): boolean => origin === "ai_generated" || origin === "ai_modified" || origin === "mixed";
const human = (origin: Origin): boolean => origin === "user_original" || origin === "standard_edit";

function combine(parts: readonly OriginState[]): OriginState {
  if (parts.length === 0) return UNKNOWN_ORIGIN;
  const origins = parts.map((p) => p.origin);
  const anyAi = origins.some(aiInvolved);
  const anyHuman = origins.some(human);
  const anyUnknown = origins.includes("unknown");
  if (!anyAi) {
    // Unknown material stays unknown: it is never promoted to "user original" or to AI.
    if (anyUnknown) return UNKNOWN_ORIGIN;
    return { origin: parts.length === 1 && origins[0] === "user_original" ? "user_original" : "standard_edit", uncertain: false };
  }
  const uncertain = anyUnknown || parts.some((p) => p.uncertain);
  if (anyHuman || anyUnknown || origins.includes("mixed")) return { origin: "mixed", uncertain };
  return { origin: origins.every((o) => o === "ai_generated") ? "ai_generated" : "ai_modified", uncertain };
}

// The origin of an item after one more server-side operation. `prev` is null for a new item.
export function deriveOrigin(prev: OriginState | null, op: ProvenanceOperation): OriginState {
  const sources = op.sources ?? [];
  switch (op.kind) {
    case "user_content":
      // Recorded AI involvement of an existing item is never erased; replaced content is a new item.
      if (prev && aiInvolved(prev.origin)) return prev;
      return op.established ? { origin: "user_original", uncertain: false } : UNKNOWN_ORIGIN;
    case "ai_generate": {
      if (sources.length === 0) return { origin: "ai_generated", uncertain: false };
      const from = combine(sources);
      if (from.origin === "ai_generated") return from;
      if (from.origin === "unknown") return { origin: "ai_modified", uncertain: true };
      if (from.origin === "mixed") return from;
      return { origin: "ai_modified", uncertain: from.uncertain };
    }
    case "ai_modify": {
      const base = prev ?? (sources.length ? combine(sources) : null);
      if (!base || base.origin === "unknown") return { origin: "ai_modified", uncertain: true };
      if (base.origin === "ai_generated" || base.origin === "mixed") return base;
      return { origin: "ai_modified", uncertain: base.uncertain };
    }
    case "standard_edit": {
      const base = prev ?? (sources.length ? combine(sources) : null);
      if (!base) return UNKNOWN_ORIGIN;
      return base.origin === "user_original" ? { origin: "standard_edit", uncertain: false } : base;
    }
    case "compose":
      return combine(prev ? [prev, ...sources] : sources);
    case "export":
      return prev ?? (sources.length === 1 && sources[0] ? sources[0] : combine(sources));
  }
}

// ---- Marking decision -------------------------------------------------------------------------

export const CHANNELS = ["visible", "watermark", "credentials"] as const;
// visible = AI disclosure a person sees; watermark = invisible digital watermark; credentials = C2PA content credentials.
export type Channel = (typeof CHANNELS)[number];

//  required       — must be applied and verified before release
//  present        — an existing, verified marking already covers it: do not add another
//  not_required   — nothing to add
//  not_applicable — this kind of content cannot carry it (a picture icon on sound)
//  review         — the rules cannot decide; a person must
export type ChannelDecision = "required" | "present" | "not_required" | "not_applicable" | "review";

export interface ExistingMark {
  // verified = checked by the server; claimed = reported (for example by a provider) but not checked.
  status: "verified" | "claimed";
  by: "provider" | "project_joy" | "external";
  // Whether the marking itself says the content involves AI.
  indicatesAi?: boolean;
}
export type ExistingMarks = Partial<Record<Channel, ExistingMark>>;

export type Disclosure = "generated" | "modified" | "general";

export interface MarkingDecision {
  ruleVersion: string;
  outcome: "mark" | "none" | "review";
  visible: ChannelDecision;
  watermark: ChannelDecision;
  credentials: ChannelDecision;
  // What the disclosure says: fully generated, modified, or the general rule (mixed or uncertain).
  disclosure: Disclosure | null;
  uncertain: boolean;
  reasons: string[];
}

export interface DecisionInput extends OriginState {
  media: Media;
  existing?: ExistingMarks;
  // The file is a part of a composed page that carries the visible disclosure itself (a
  // background or decoration inside a Memory Book page). Only the visible channel changes: the
  // machine-readable markings of the part stay required. A file handed out by itself is never embedded.
  embedded?: boolean;
}

// What the disclosure of AI-involved content says. The same wording rule as before, shared with the engines.
export const disclosureFor = (state: OriginState): Disclosure =>
  state.uncertain || state.origin === "mixed" ? "general" : state.origin === "ai_generated" ? "generated" : "modified";

export function decideMarking(input: DecisionInput): MarkingDecision {
  const existing = input.existing ?? {};
  const reasons: string[] = [];
  const ai = aiInvolved(input.origin);
  const done = (visible: ChannelDecision, watermark: ChannelDecision, credentials: ChannelDecision, disclosure: Disclosure | null): MarkingDecision => {
    const all = [visible, watermark, credentials];
    const outcome = all.includes("review") ? "review" : all.includes("required") ? "mark" : "none";
    return { ruleVersion: MARKING_RULE_VERSION, outcome, visible, watermark, credentials, disclosure, uncertain: ai && input.uncertain, reasons };
  };

  if (!ai) {
    // Never label content as AI without an established AI operation. A verified marking that
    // itself says "AI" contradicts the records: a person decides, nothing is added or removed.
    const contradicted = CHANNELS.filter((c) => existing[c]?.status === "verified" && existing[c]?.indicatesAi);
    if (contradicted.length) {
      reasons.push("verified_ai_marking_without_recorded_ai");
      const each = (c: Channel): ChannelDecision => (contradicted.includes(c) ? "review" : "not_required");
      return done(each("visible"), each("watermark"), each("credentials"), null);
    }
    reasons.push(input.origin === "unknown" ? "origin_unknown_not_labelled" : "no_ai_involvement");
    return done("not_required", "not_required", "not_required", null);
  }

  const disclosure = disclosureFor(input);
  reasons.push(`origin_${input.origin}`);
  if (input.uncertain) reasons.push("classification_uncertain_general_rule");

  if (input.media === "text" || input.media === "other") {
    reasons.push("no_rule_for_media");
    return done("review", "review", "review", disclosure);
  }

  // Each channel is decided on its own: a visible icon never stands in for machine-readable marking.
  const channel = (c: Channel): ChannelDecision => {
    if (c === "visible" && input.media === "audio") return "not_applicable";
    if (c === "visible" && input.embedded) {
      reasons.push("visible_carried_by_composition");
      return "not_required";
    }
    const mark = existing[c];
    if (mark?.status === "verified" && mark.indicatesAi !== false) {
      reasons.push(`${c}_already_verified`);
      return "present";
    }
    if (mark) reasons.push(`${c}_existing_not_verified`);
    return "required";
  };
  return done(channel("visible"), channel("watermark"), channel("credentials"), disclosure);
}

// Whether content of this origin carries the visible AI disclosure when it is shown by itself.
// A composed page asks this for its parts: one disclosing part makes the page disclose.
export function needsVisibleDisclosure(input: Omit<DecisionInput, "embedded">): boolean {
  const visible = decideMarking(input).visible;
  return visible === "required" || visible === "present";
}

// ---- Composed pages (order 32.1) -----------------------------------------------------------------

// The role a file plays inside a composed page (a Memory Book cover or page):
//  content    — what the page shows: a photo or a film placed in it
//  decoration — what the page is dressed with: its cover or leaf design, its background, frames,
//               ornaments and other decorations
// The role comes from where the book itself stores the file, never from what the file looks like
// and never from whether people can be seen in it.
export type PartRole = "content" | "decoration";

export interface PagePart {
  role: PartRole;
  // The central decision for this file shown by itself asks for the visible disclosure.
  discloses: boolean;
}

// Whether a composed page carries the visible AI disclosure. Decoration made by a generator
// (a background, a fictional landscape, flowers, a frame, an ornament, an artistic design) does
// not put an icon on the page by itself. The page discloses when something it shows as content
// needs the disclosure by the central rules, which is where a generated or manipulated depiction
// is recorded. Only the page's visible icon is decided here: every part keeps its own
// machine-readable markings, credentials and origin record, and a file handed out by itself is
// decided by itself.
export function pageNeedsDisclosure(parts: readonly PagePart[]): boolean {
  return parts.some((part) => part.role === "content" && part.discloses);
}

// ---- Release guard ----------------------------------------------------------------------------

export interface ChannelResult {
  verified: boolean;
  // provider = the generator's provider; marking_service = an outside marking provider; existing = found in the file.
  by?: "provider" | "project_joy" | "marking_service" | "existing";
  engine?: string;
}
export type MarkingResults = Partial<Record<Channel, ChannelResult>>;

// Channels that must still be applied and verified before the file may be released.
export function missingMarkings(decision: Pick<MarkingDecision, Channel>, results: MarkingResults = {}): Channel[] {
  return CHANNELS.filter((c) => (decision[c] === "required" && !results[c]?.verified) || decision[c] === "review");
}
export const releasable = (decision: Pick<MarkingDecision, Channel>, results?: MarkingResults): boolean => missingMarkings(decision, results).length === 0;

// ---- Public, machine-readable statement -------------------------------------------------------

// The only facts a public marking may carry. No user, project, order, prompt or file name.
export interface PublicMarkingClaims {
  producer: "Project Joy";
  aiInvolved: true;
  disclosure: Disclosure;
  // IPTC digital source type, the vocabulary C2PA uses.
  digitalSourceType: string;
  ruleVersion: string;
  markedAt: string;
}
const IPTC = "http://cv.iptc.org/newscodes/digitalsourcetype/";
export function publicMarkingClaims(decision: Pick<MarkingDecision, "disclosure" | "ruleVersion">, markedAt: Date): PublicMarkingClaims | null {
  if (!decision.disclosure) return null;
  return {
    producer: "Project Joy",
    aiInvolved: true,
    disclosure: decision.disclosure,
    digitalSourceType: IPTC + (decision.disclosure === "generated" ? "trainedAlgorithmicMedia" : "compositeWithTrainedAlgorithmicMedia"),
    ruleVersion: decision.ruleVersion,
    markedAt: markedAt.toISOString(),
  };
}
