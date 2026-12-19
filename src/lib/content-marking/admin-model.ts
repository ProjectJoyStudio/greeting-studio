// AI Content Marking Management (order 31): browser-safe types, permitted ranges and URL state
// of the administrative pages. Nothing here decides a marking or reads the database.
import { z } from "zod";
import { CAL_UUID } from "@/lib/greeting-calendar/admin-model";

/** The one individual permission: an Editor needs it to open the section; Admins do not. */
export const MARKING_VIEW_PERMISSION = "view_ai_marking";
/** view = open the pages; manage = save settings, engines, limits, retries and batches (Admin, Super Admin). */
export type MarkAdminRights = { view: boolean; manage: boolean; superAdmin: boolean };
export const NO_MARK_ADMIN_RIGHTS: MarkAdminRights = { view: false, manage: false, superAdmin: false };

export type MarkResult<T> = { ok: true; data: T } | { ok: false; code: "forbidden" | "unavailable" };
export type MarkPage<T> = { rows: T[]; total: number; page: number; pageSize: number };
export const MARK_PAGE_SIZE = 25;

// ---- URL state shared by the pages ----
export type MarkSearch = {
  range?: string; from?: string; to?: string; status?: string; outcome?: string; view?: string; user?: string;
  product?: string; media?: string; provider?: string; model?: string; ref?: string; page?: number;
};
export type MarkPatch = { [K in keyof MarkSearch]?: MarkSearch[K] | undefined };
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const WORD = /^[a-z_]{1,40}$/;
/** Provider, model and order or project references: no quotes, commas or brackets. */
export const MARK_REF = /^[\w.:/@-]{1,160}$/;

export function readMarkSearch(search: Record<string, unknown>): MarkSearch {
  const out: MarkSearch = {};
  const text = (key: string, shape: RegExp): string | undefined => {
    const value = search[key];
    return typeof value === "string" && shape.test(value) ? value : undefined;
  };
  const range = text("range", WORD); if (range) out.range = range;
  const from = text("from", DATE); if (from) out.from = from;
  const to = text("to", DATE); if (to) out.to = to;
  const status = text("status", WORD); if (status) out.status = status;
  const outcome = text("outcome", WORD); if (outcome) out.outcome = outcome;
  const view = text("view", WORD); if (view) out.view = view;
  const user = text("user", CAL_UUID); if (user) out.user = user;
  const product = text("product", WORD); if (product) out.product = product;
  const media = text("media", WORD); if (media) out.media = media;
  const provider = text("provider", MARK_REF); if (provider) out.provider = provider;
  const model = text("model", MARK_REF); if (model) out.model = model;
  const ref = text("ref", MARK_REF); if (ref) out.ref = ref;
  const page = Number(search["page"]);
  if (Number.isInteger(page) && page > 1 && page <= 100000) out.page = page;
  return out;
}
/** Applies a change to the URL state; an undefined or empty value removes that field. */
export function mergeMarkSearch(prev: MarkSearch, patch: MarkPatch): MarkSearch {
  const merged: Record<string, unknown> = { ...prev };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || value === "") delete merged[key]; else merged[key] = value;
  }
  return readMarkSearch(merged);
}

export const markAdminHead = (title: string) => ({ meta: [
  { title: `${title} — Project Joy Admin` },
  { name: "description", content: `AI content marking administration: ${title}. Staff only.` },
  { property: "og:title", content: `${title} — Project Joy Admin` },
  { property: "og:description", content: `AI content marking administration: ${title}. Staff only.` },
  { property: "og:type", content: "website" },
  { name: "twitter:card", content: "summary" },
  { name: "robots", content: "noindex, nofollow" },
] });

// ---- Stored vocabulary (the same words the database uses) ----
export const RECORD_STATUSES = ["pending", "processing", "applied", "verified", "not_required", "needs_review", "failed", "superseded"] as const;
export type RecordStatus = (typeof RECORD_STATUSES)[number];
export const RECORD_OUTCOMES = ["mark", "none", "review"] as const;
export type RecordOutcome = (typeof RECORD_OUTCOMES)[number];
export const RULE_MEDIA = ["image", "video", "audio"] as const;
export type RuleMedia = (typeof RULE_MEDIA)[number];

// ---- Saved configuration ----
export const CONFIG_SECTIONS = ["appearance", "rules", "engines", "finance", "rates"] as const;
export type ConfigSection = (typeof CONFIG_SECTIONS)[number];

// The icon is always one of the official European Commission files. What may be chosen:
//  variant — the official 50% transparent disc or the official solid disc
//  label   — the basic "AI" icon, or the official "AI generated" / "AI modified" icons by origin
//  size, margin, corner — inside ranges that keep the icon compact and readable
//  autoContrast — black or white from the real background; off = always fixedTone
export const APPEARANCE_LIMITS = { size: { min: 5, max: 12, step: 0.5 }, margin: { min: 1.5, max: 6, step: 0.5 } } as const;
export const MARK_CORNERS = ["bottom-right", "bottom-left", "top-right", "top-left"] as const;
export const appearanceSchema = z.object({
  variant: z.enum(["transparent", "solid"]),
  label: z.enum(["basic", "specific"]),
  sizePercent: z.number().min(APPEARANCE_LIMITS.size.min).max(APPEARANCE_LIMITS.size.max),
  marginPercent: z.number().min(APPEARANCE_LIMITS.margin.min).max(APPEARANCE_LIMITS.margin.max),
  corner: z.enum(MARK_CORNERS),
  autoContrast: z.boolean(),
  fixedTone: z.enum(["black", "white"]),
}).strict();
export type MarkAppearance = z.infer<typeof appearanceSchema>;
/** What the marking code draws today (icon.ts): official 50% icon, 7% of the shorter side, bottom-right. */
export const DEFAULT_APPEARANCE: MarkAppearance = {
  variant: "transparent", label: "basic", sizePercent: 7, marginPercent: 2.5, corner: "bottom-right", autoContrast: true, fixedTone: "black",
};

// A rule can only be made stricter: "review" sends such content to a person before release.
// There is no value that removes a mandatory marking.
export const RULE_MODES = ["standard", "review"] as const;
export type RuleMode = (typeof RULE_MODES)[number];
export const rulesSchema = z.record(z.string().regex(WORD), z.object({
  image: z.enum(RULE_MODES).optional(), video: z.enum(RULE_MODES).optional(), audio: z.enum(RULE_MODES).optional(),
}).strict());
export type MarkRules = z.infer<typeof rulesSchema>;

// Primary and backup engine for each kind of marking. null = the built-in order.
export const ENGINE_SLOTS = ["image", "video", "audio", "watermark", "credentials"] as const;
export type EngineSlot = (typeof ENGINE_SLOTS)[number];
const slotSchema = z.object({ primary: z.string().max(120).nullable(), backup: z.string().max(120).nullable() }).strict();
export const enginesSchema = z.object({
  image: slotSchema.optional(), video: slotSchema.optional(), audio: slotSchema.optional(),
  watermark: slotSchema.optional(), credentials: slotSchema.optional(),
}).strict();
export type EngineSelection = z.infer<typeof enginesSchema>;
/** Which engines belong to a slot: by what they mark and what kind of file they take. */
export function engineFitsSlot(engine: { channel: string; media: readonly string[] }, slot: EngineSlot): boolean {
  if (slot === "image" || slot === "video") return engine.channel === "visible" && engine.media.includes(slot);
  if (slot === "audio") return engine.media.includes("audio") && engine.channel !== "credentials";
  if (slot === "watermark") return engine.channel === "watermark" && !engine.media.includes("audio");
  return engine.channel === "credentials";
}

// Warning thresholds only: reaching one never stops or cancels anything.
export const FINANCE_MAX = 1_000_000;
const money = z.number().min(0).max(FINANCE_MAX).nullable();
export const financeSchema = z.object({ currency: z.string().regex(/^[A-Z]{3}$/), dailyWarning: money, monthlyWarning: money }).strict();
export type MarkFinance = z.infer<typeof financeSchema>;
export const DEFAULT_FINANCE: MarkFinance = { currency: "USD", dailyWarning: null, monthlyWarning: null };

// Calculation rates of the marking engines (order 32.1): what one unit of recorded usage costs.
// A rate only prices usage for the estimate. It never limits, stops or charges anything, and an
// engine without a rate leaves its files "unknown".
//   file     — each marking the engine ran on a file
//   megabyte — the size of the file it was given
//   minute   — the time the engine worked on it
export const RATE_UNITS = ["file", "megabyte", "minute"] as const;
export type RateUnit = (typeof RATE_UNITS)[number];
export const RATE_MAX = 1_000_000;
export const rateSchema = z.object({
  rate: z.number().min(0).max(RATE_MAX), currency: z.string().regex(/^[A-Z]{3}$/), unit: z.enum(RATE_UNITS),
}).strict();
export type EngineRate = z.infer<typeof rateSchema>;
export const ratesSchema = z.record(z.string().min(1).max(120), rateSchema);
export type MarkRates = z.infer<typeof ratesSchema>;
/** The recorded usage of one engine run and what it costs at a rate; null when the usage needed is not recorded. */
export function estimateRun(rate: EngineRate, usage: { bytes: number | null; ms: number | null }): number | null {
  if (rate.unit === "file") return rate.rate;
  if (rate.unit === "megabyte") return usage.bytes === null ? null : (rate.rate * usage.bytes) / 1_048_576;
  return usage.ms === null ? null : (rate.rate * usage.ms) / 60_000;
}
/** Financial data: Admin and Super Admin only. `engines` are the registered engines a rate can be set for. */
export type MarkRatesData = { rates: Saved<MarkRates>; engines: Array<{ id: string; source: string; paid: boolean }>; currency: string };

export const CONFIG_SCHEMAS = { appearance: appearanceSchema, rules: rulesSchema, engines: enginesSchema, finance: financeSchema, rates: ratesSchema } as const;
export type Saved<T> = { value: T; version: number; updatedAt: string | null; ruleVersion: string | null };
export type ConfigChange = { section: string; version: number; ruleVersion: string | null; changedBy: string | null; changedAt: string };
export type MarkSettingsData = {
  appearance: Saved<MarkAppearance>; rules: Saved<MarkRules>; ruleVersion: string; products: string[];
  /** Per media: what the central rule requires of AI content (never editable here). */
  mandatory: Record<RuleMedia, { visible: string; watermark: string; credentials: string }>;
  history: ConfigChange[];
};
export type SaveResult = { ok: true; version: number } | { ok: false; code: "forbidden" | "invalid" | "conflict" | "failed" };

// ---- Statistics, monitoring, expenses ----
type Counts<K extends string> = Record<K, number>;
export type MarkStats = Counts<"total" | "processed" | "by_provider" | "by_project_joy" | "by_service" | "visible" | "watermark" | "credentials"
  | "not_required" | "pending" | "verified" | "applied" | "failed" | "needs_review" | "origin_pending"> & {
  groups: Array<Counts<"total" | "verified" | "pending" | "failed" | "not_required" | "held"> & { product: string; media: string }>;
};
export type MarkMonitor = {
  now: string;
  settings: { processing_enabled: boolean; enforced: boolean; scheduling_enabled: boolean; scheduling_since: string | null; recording_since: string };
  jobs: Counts<"queued" | "running" | "failed" | "done_24h" | "delayed" | "stalled" | "requested" | "in_batches" | "retried" | "attempts_max">
    & { oldest_queued: string | null; last_taken: string | null };
  backlog: number;
  records: Counts<"pending" | "processing" | "finished_24h" | "failed_24h"> & { avg_ms_24h: number | null; max_ms_24h: number | null; last_processed: string | null };
  batches_running: number; batches_paused: number; origin_pending: number;
  workerConfigured: boolean;
};
export type Money = { currency: string; amount: number };
// Three kinds of cost that are never added together (order 32.1):
//   reported  — amount/currency: what the engine itself reported
//   estimated — calculated from recorded usage and the rate saved with each engine run when it
//               happened (order 32.2), only for files without a reported cost whose every
//               engine run has such a rate; a later change of a rate never changes it
//   unknown   — processed files with neither
export type ExpenseGroup = {
  key: string; media?: string; currency: string | null; amount: number | null; files: number; unknown: number;
  estimated: Money[]; estimated_files: number;
};
export type MarkExpenses = {
  files: number; unknown: number; reported: Array<Money & { files: number }>; estimated: Array<Money & { files: number }>;
  by_provider: ExpenseGroup[]; by_engine: ExpenseGroup[]; by_product: ExpenseGroup[];
  daily: Array<Money & { day: string; files: number }>; monthly: Array<Money & { month: string; files: number }>;
  daily_estimated: Array<Money & { day: string; files: number }>; monthly_estimated: Array<Money & { month: string; files: number }>;
  today: Money[]; this_month: Money[]; today_estimated: Money[]; this_month_estimated: Money[];
  batches: Array<{ currency: string; spent: number; limit: number }>;
  finance: Saved<MarkFinance>;
};
// A reached warning threshold (order 32). Informative only: it never stops or cancels anything.
export type ExpenseWarning = {
  id: string; scope: "daily" | "monthly"; period: string; currency: string; threshold: number;
  /** What the engines reported; unknown and estimated costs are kept apart and never added to it. */
  reported: number; unknown_files: number; estimated: number | null;
  first_reached_at: string; last_seen_at: string; acknowledged_at: string | null;
};
export type MarkWarnings = { warnings: ExpenseWarning[]; open: number; unread: number };
/** The amount of one currency in a list; 0 when nothing was reported in it. */
export const amountIn = (list: readonly Money[], currency: string): number => list.find((m) => m.currency === currency)?.amount ?? 0;
/** A threshold is reached only when one is set and the reported amount is at or above it. */
export const thresholdReached = (amount: number, threshold: number | null): boolean => threshold !== null && threshold > 0 && amount >= threshold;

// ---- Engines and activation ----
// configured  — everything it needs is in place and its work is recorded
// unverified  — in place, but no recorded result confirms it yet
// unavailable — something it needs is missing
// disabled    — switched off (locked until the owner authorizes activation)
export type MarkState = "configured" | "unverified" | "unavailable" | "disabled";
export type EngineRow = {
  id: string; source: string; channel: string; media: string[]; formats: string[]; role: string; paid: boolean;
  available: boolean; reason: string | null; applied: number; failures: number; unavailable: number; lastFailure: string | null; lastReason: string | null;
};
export const engineState = (e: Pick<EngineRow, "available" | "applied">): MarkState => (!e.available ? "unavailable" : e.applied > 0 ? "configured" : "unverified");
/** Several engines of one kind: the best state any of them has. */
export function groupState(engines: readonly Pick<EngineRow, "available" | "applied">[]): MarkState {
  const states = engines.map(engineState);
  return states.includes("configured") ? "configured" : states.includes("unverified") ? "unverified" : "unavailable";
}
export type ProviderRow = {
  provider: string; model: string | null; format: string; activation: string; credentials: string; watermark: string; scheme: string | null; publicDetector: boolean;
};
export type MarkEnginesData = { engines: EngineRow[]; providers: ProviderRow[]; selection: Saved<EngineSelection>; workerConfigured: boolean };
// Order 32: every part of the infrastructure with its state and the facts that state rests on.
//   worker      — address and shared secret saved on the website; "configured" only after the
//                 worker itself answered a signed question
//   auth        — the shared signing secret (request and answer signatures)
//   certificate — the C2PA signing certificate and key in the worker's own secret store
//   trust       — the list of trusted certificate authorities in the worker
//   scheduler   — the background callback and its schedule
export type InfraItem = { state: MarkState; facts: string[] };
export type MarkReadiness = { ready: boolean; missing: string[] };
export type MarkSecurity = {
  settings: MarkMonitor["settings"]; workerConfigured: boolean; workerUsed: boolean;
  visible: MarkState; watermark: MarkState; credentials: MarkState; engines: EngineRow[];
  infra: { worker: InfraItem; auth: InfraItem; certificate: InfraItem; trust: InfraItem; scheduler: InfraItem };
  workerCheck: { at: string | null; result: string | null; error: string | null };
  /** What each switch still needs before the owner could authorize it. The switches stay locked. */
  readiness: { processing: MarkReadiness; enforcement: MarkReadiness; scheduling: MarkReadiness };
};

// ---- History ----
export type MarkRecordRow = {
  id: string; product: string; media: string | null; provider: string | null; generator: string | null; origin: string; uncertain: boolean;
  outcome: string; visible: string; watermark: string; credentials: string; status: string; rule_version: string;
  user_id: string | null; project_id: string | null; order_id: string | null; attempts: number; created_at: string;
  verified_at: string | null; cost: number | null; cost_currency: string | null; failure_reason: string | null;
};
export type MarkStep = { channel: string; engine: string | null; result: string; reason: string | null; ms: number; role?: string; fallbackFrom?: string; fallbackReason?: string };
export type MarkJobRow = {
  id: string; product: string; content_ref: string; status: string; attempts: number; max_attempts: number; outcome: string | null; last_error: string | null;
  usage: string; user_id: string | null; project_id: string | null; enqueued_at: string; updated_at: string; finished_at: string | null;
  requested_at: string | null; backlog_batch_id: string | null; content_created_at: string | null;
  history: Array<{ at?: string; attempt?: number; outcome?: string; note?: string }>;
};
export type MarkRecordDetail = {
  record: MarkRecordRow & {
    output_ref: string; provenance_version: number; reasons: string[]; applied_at: string | null; updated_at: string; duration_ms: number | null;
    /** Whether a marked copy is recorded; the file itself is never linked here. */
    marked: { sha256: string | null; size: number | null } | null;
    verification: Record<string, { verified?: boolean; by?: string; engine?: string }>;
    steps: MarkStep[]; errors: string[]; mode: string | null; providerMarking: string | null;
    /** The saved icon appearance the visible mark was drawn with (0 = built-in default), when processed. */
    appearanceVersion: number | null;
    /** An administrator's stricter rule sent this decision to review; it can be confirmed. */
    reviewByRule: boolean;
  };
  provenance: { id: string; content_ref: string; media: string; origin: string; uncertain: boolean; version: number; provider: string | null; generator: string | null;
    created_at: string; inspected_at: string | null; existing: Record<string, { status?: string; by?: string }> } | null;
  /** sourceUnestablished: the operation was an edit or a copy whose source could not be established. */
  operations: Array<{ id: string; kind: string; provider: string | null; generator: string | null; origin_after: string; uncertain_after: boolean; created_at: string; sourceUnestablished: boolean }>;
  jobs: MarkJobRow[];
  copies: Array<{ id: string; state: string; sha256: string | null; size: number | null; created_at: string; activated_at: string | null }>;
};
export type RecordFilters = {
  user: string | null; ref: string | null; product: string | null; provider: string | null; model: string | null; media: string | null;
  status: RecordStatus | null; outcome: RecordOutcome | null; from: string | null; to: string | null;
};

// ---- Failures and queue ----
export const QUEUE_VIEWS = ["jobs", "origin", "backlog", "batches"] as const;
export type QueueView = (typeof QUEUE_VIEWS)[number];
export type OriginFailureRow = { id: string; product: string; content_ref: string; kind: string; error: string | null; attempts: number; status: string; created_at: string; updated_at: string };
export type BatchRow = {
  id: string; status: string; approved_by: string; approved_at: string; note: string | null; product: string | null; job_count: number;
  max_concurrency: number; cost_limit: number; cost_currency: string; cost_spent: number; pause_reason: string | null; finished_at: string | null;
};
export type BacklogLimitsData = { batchMax: number; concurrency: number; costLimit: number; costCurrency: string };
export type MarkQueueData = {
  failedJobs: number; originPending: number; backlogTotal: number;
  backlog: Array<{ product: string; jobs: number; oldest: string | null; newest: string | null }>;
  limits: BacklogLimitsData;
  jobs: MarkPage<MarkJobRow> | null; origin: MarkPage<OriginFailureRow> | null; batches: MarkPage<BatchRow> | null;
};
export const BACKLOG_BOUNDS = { batchMax: 5000, concurrency: 10, costLimit: 100000 } as const;
export type ActionResult = { ok: true } | { ok: false; code: string };
export type MarkGrantRow = { userId: string; email: string | null; granted: boolean };
