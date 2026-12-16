// Customer support, stage 8: statistics, monitoring, operator performance, satisfaction,
// alerts, the action history and retention settings. Browser-safe types and URL state.
// Every figure comes from database records; a missing figure is null and shown as "no data".

export const STAT_RANGES = ["today", "week", "month", "year", "custom"] as const;
export type StatRange = (typeof STAT_RANGES)[number];
export const ACTION_SOURCES = ["all", "status", "assignment", "operator", "settings", "assist"] as const;
export type ActionSource = (typeof ACTION_SOURCES)[number];

export type StatSearch = { range?: string; from?: string; to?: string; page?: number; src?: string };
export type StatPatch = { [K in keyof StatSearch]?: StatSearch[K] | undefined };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const validDay = (value: unknown): value is string => typeof value === "string" && DAY.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

export function readStatSearch(search: Record<string, unknown>): StatSearch {
  const out: StatSearch = {};
  const range = search["range"];
  if (typeof range === "string" && (STAT_RANGES as readonly string[]).includes(range)) out.range = range;
  if (validDay(search["from"])) out.from = search["from"];
  if (validDay(search["to"])) out.to = search["to"];
  const src = search["src"];
  if (typeof src === "string" && (ACTION_SOURCES as readonly string[]).includes(src)) out.src = src;
  const page = Number(search["page"]);
  if (Number.isInteger(page) && page > 1 && page <= 4000) out.page = page;
  return out;
}
export function mergeStatSearch(prev: StatSearch, patch: StatPatch): StatSearch {
  const merged: Record<string, unknown> = { ...prev };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || value === "") delete merged[key]; else merged[key] = value;
  }
  return readStatSearch(merged);
}

export interface StatWindow { range: StatRange; from: string; to: string }
const DAY_MS = 86_400_000;

/**
 * The period a page shows, in UTC: today = since midnight, week / month / year = the last
 * 7 / 30 / 365 days including today, custom = whole days from..to. A custom range without
 * both valid dates falls back to today.
 */
export function statWindow(search: StatSearch, now: Date = new Date()): StatWindow {
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const end = new Date(midnight + DAY_MS).toISOString();
  const since = (days: number) => new Date(midnight - (days - 1) * DAY_MS).toISOString();
  const range = (STAT_RANGES as readonly string[]).includes(search.range ?? "") ? (search.range as StatRange) : "today";
  if (range === "custom" && search.from && search.to) {
    const from = Date.parse(`${search.from}T00:00:00Z`);
    const to = Date.parse(`${search.to}T00:00:00Z`) + DAY_MS;
    if (to > from) return { range, from: new Date(from).toISOString(), to: new Date(to).toISOString() };
  }
  if (range === "week") return { range, from: since(7), to: end };
  if (range === "month") return { range, from: since(30), to: end };
  if (range === "year") return { range, from: since(365), to: end };
  return { range: "today", from: since(1), to: end };
}

/** Seconds as "3 d 4 h", "2 h 5 min", "7 min" or "40 s"; null stays null (no data). */
export function durationText(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return null;
  const s = Math.round(seconds);
  if (s < 60) return `${s} s`;
  const minutes = Math.floor(s / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ${minutes % 60} min`;
  return `${Math.floor(hours / 24)} d ${hours % 24} h`;
}

export interface NowCounts { fresh: number; active: number; waiting: number; processing: number; unassigned: number; unanswered: number; overdue: number; aiAnswering: number }
export interface Average { n: number; seconds: number | null }
export interface StatsPage {
  window: StatWindow;
  now: NowCounts;
  total: number; doneNow: number; created: number; completed: number;
  firstResponse: Average; resolution: Average;
  aiResolved: number; aiEscalated: number; reopened: number;
  /** cost = recorded cost of paid AI requests; reported = the part a provider reported itself. null = nothing recorded. */
  ai: { paid: number; failures: number; cost: number | null; reported: number | null; currency: string | null };
  /** cost = an estimate from the price an administrator entered; null without a price. */
  translation: { chars: number; requests: number; failures: number; cost: number | null; currency: string | null };
  assist: Record<string, number>;
  ratings: { n: number; avg: number | null };
  operators: { active: number; available: number };
  byOperator: Array<{ userId: string; name: string; active: boolean; assigned: number }>;
}
export interface MonitorOperator { userId: string; name: string; jobTitle: string | null; availability: string; connected: boolean; load: number; limit: number; unanswered: number }
export interface WaitingRequest { id: string; reference: string; priority: string; section: string | null; assignedTo: string | null; assigneeName: string | null; since: string }
export interface ServiceState { on: boolean; pausedUntil: string | null; lastErrorAt: string | null; lastErrorCode: string | null }
export interface MonitorPage {
  at: string; now: NowCounts; overdueMinutes: number;
  operators: MonitorOperator[]; waiting: WaitingRequest[];
  assist: { pending: number; active: number };
  ai: ServiceState & { running: number };
  translation: ServiceState & { pending: number };
}
export interface OperatorPerf {
  userId: string; name: string; employeeName: string; jobTitle: string | null; active: boolean;
  assigned: number; transferred: number; completed: number; resolutionSeconds: number | null;
  firstN: number; firstSeconds: number | null; unanswered: number; activeNow: number; reopened: number;
  /** ratingAvg is null when no customer rated this operator's requests in the period. */
  ratings: number; ratingAvg: number | null; assistRequested: number; assistHeld: number;
}
export interface Feedback {
  id: string; requestId: string; reference: string; rating: number; comment: string | null; at: string;
  operatorId: string | null; operatorName: string | null; aiOnly: boolean; earlier: number;
}
export interface Satisfaction {
  window: StatWindow; n: number; avg: number | null; dist: Record<string, number>;
  /** Completed requests of the period and how many of them have no rating at all. */
  completed: number; unrated: number; rows: Feedback[]; page: number; hasMore: boolean;
}
export interface PerformancePage { window: StatWindow; operators: OperatorPerf[] }
export interface OperatorPerfPage { window: StatWindow; operator: OperatorPerf | null; feedback: Satisfaction }

export type AlertKind = "overdue" | "unanswered" | "no_operators" | "workload" | "ai_failure" | "translation_failure" | "no_price" | "spending" | "errors";
export interface AlertLimit { service: "ai" | "translation"; period: "day" | "month"; unit: "money" | "requests" | "chars"; used: number; limit: number }
export interface SupAlert {
  kind: AlertKind; level: "bad" | "warn"; count: number | null;
  requests: Array<{ id: string; reference: string; since: string; assigneeName: string | null }>;
  operators: Array<{ userId: string; name: string; load: number; limit: number }>;
  limits: AlertLimit[];
  code: string | null; at: string | null; pausedUntil: string | null; threshold: number | null;
  detail: { cleanupRuns: number; cleanupFiles: number; aiExpired: number } | null;
}
export interface AlertsPage { alerts: SupAlert[]; emailEnabled: boolean; currency: string | null }

export interface ActionRow {
  id: string; source: Exclude<ActionSource, "all">; at: string; action: string; actorType: string;
  actorId: string | null; actorName: string | null; requestId: string | null; reference: string | null;
  fromName: string | null; toName: string | null; operatorName: string | null; entity: string | null; sessionId: string | null;
}
export interface ActionsPage { rows: ActionRow[]; page: number; hasMore: boolean }

// ---- Settings and retention ----

export const RETENTION_CATEGORIES = [
  "customer_operator", "customer_ai", "internal_chat", "internal_notes", "attachments",
  "assist_history", "operator_actions", "ai_records", "kb_history",
] as const;
export type RetentionCategory = (typeof RETENTION_CATEGORIES)[number];
/** Days a category is kept; null = unlimited, 0 = eligible at once. */
export type RetentionMap = Record<RetentionCategory, number | null>;
export const RETENTION_DAYS_MAX = 999_999_999;
export const ALERT_SWITCHES = ["alertUnanswered", "alertNoOperators", "alertWorkload", "alertFailures", "alertSpending", "alertErrors"] as const;
export type AlertSwitch = (typeof ALERT_SWITCHES)[number];

export interface Stage8Settings extends Record<AlertSwitch, boolean> {
  overdueMinutes: number; workloadThreshold: number; spendWarnPercent: number; cleanupBatch: number; emailTo: string | null;
}
export const SETTING_LIMITS = { overdueMinutes: [1, 100_000], workloadThreshold: [1, 100_000], spendWarnPercent: [1, 100], cleanupBatch: [1, 500] } as const;
export interface CleanupRun { id: string; startedAt: string; finishedAt: string | null; status: string; counts: Record<string, number>; filesDeleted: number; filesFailed: number; error: string | null }
export interface SettingsPage {
  settings: Stage8Settings; retention: RetentionMap;
  /** Both are locked off in the database until the owner authorizes them. */
  cleanupEnabled: boolean; emailEnabled: boolean;
  runs: CleanupRun[]; filesPending: number; filesFailed: number; protectedRequests: number;
}

/** A retention text box: "" = unlimited, a whole number of days otherwise; undefined = cannot be saved. */
export function retentionOf(text: string): number | null | undefined {
  const value = text.trim();
  if (!value) return null;
  if (!/^\d{1,9}$/.test(value)) return undefined;
  return Number(value);
}
/** Categories whose period becomes shorter: records would become eligible for cleanup earlier. */
export function shortened(before: RetentionMap, after: RetentionMap): RetentionCategory[] {
  return RETENTION_CATEGORIES.filter((c) => after[c] !== null && (before[c] === null || (after[c] as number) < (before[c] as number)));
}

/** A customer's own rating of a completed request. */
export interface SupportRating { rating: number; comment: string | null; at: string }
export const RATING_COMMENT_MAX = 500;
