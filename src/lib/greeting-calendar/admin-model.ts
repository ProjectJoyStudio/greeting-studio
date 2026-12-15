// Greeting Calendar administration (order 17): shared, browser-safe types and
// small pure rules. Everything here is read-only data about the calendar and
// its reminder history; nothing in this section changes records.

export const CALENDAR_ADMIN_PERMISSION = "view_greeting_calendar";
export type CalendarAdminRights = { allowed: boolean; superAdmin: boolean };
export const NO_CALENDAR_ADMIN_RIGHTS: CalendarAdminRights = { allowed: false, superAdmin: false };

export type CalResult<T> = { ok: true; data: T } | { ok: false; code: "forbidden" | "unavailable" };
export type CalPage<T> = { rows: T[]; total: number; page: number; pageSize: number };
export const CAL_PAGE_SIZE = 25;

// ---- URL state shared by every administration page ----
export const CAL_RANGES = ["all", "today", "week", "month", "year", "custom"] as const;
export type CalRange = (typeof CAL_RANGES)[number];
export type CalSearch = {
  range?: string; from?: string; to?: string; status?: string; trouble?: string;
  user?: string; event?: string; occurrence?: string; view?: string; page?: number;
};
export type CalPatch = { [K in keyof CalSearch]?: CalSearch[K] | undefined };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const WORD = /^[a-z_]{1,40}$/;
export const CAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function readCalSearch(search: Record<string, unknown>): CalSearch {
  const out: CalSearch = {};
  const text = (key: string, shape: RegExp): string | undefined => {
    const value = search[key];
    return typeof value === "string" && shape.test(value) ? value : undefined;
  };
  const range = text("range", WORD); if (range) out.range = range;
  const from = text("from", DATE); if (from) out.from = from;
  const to = text("to", DATE); if (to) out.to = to;
  const status = text("status", WORD); if (status) out.status = status;
  const trouble = text("trouble", WORD); if (trouble) out.trouble = trouble;
  const view = text("view", WORD); if (view) out.view = view;
  const user = text("user", CAL_UUID); if (user) out.user = user;
  const event = text("event", CAL_UUID); if (event) out.event = event;
  const occurrence = text("occurrence", CAL_UUID); if (occurrence) out.occurrence = occurrence;
  const page = Number(search["page"]);
  if (Number.isInteger(page) && page > 1 && page <= 100000) out.page = page;
  return out;
}

/** Applies a change to the URL state; an undefined value removes that field. */
export function mergeCalSearch(prev: CalSearch, patch: CalPatch): CalSearch {
  const merged: Record<string, unknown> = { ...prev };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || value === "") delete merged[key]; else merged[key] = value;
  }
  return readCalSearch(merged);
}

export function effectiveRange(search: CalSearch, fallback: CalRange): CalRange {
  return (CAL_RANGES as readonly string[]).includes(search.range ?? "") ? (search.range as CalRange) : fallback;
}

/** The period as two moments in the administrator's own timezone; null = open end. */
export function rangeBounds(range: CalRange, from: string | undefined, to: string | undefined, now: Date = new Date()): { from: string | null; to: string | null } {
  const dayStart = (offset: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
  const local = (date: string, addDays: number) =>
    new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)) + addDays).toISOString();
  const back = { today: 0, week: 6, month: 29, year: 364 } as const;
  if (range === "all") return { from: null, to: null };
  if (range === "custom") return { from: from ? local(from, 0) : null, to: to ? local(to, 1) : null };
  return { from: dayStart(-back[range]).toISOString(), to: dayStart(1).toISOString() };
}

// ---- Statuses ----
export const CAL_OCCURRENCE_STATUSES = ["active", "acknowledged", "completed_unacknowledged", "missed", "cancelled", "not_eligible"] as const;
export type CalOccurrenceStatus = (typeof CAL_OCCURRENCE_STATUSES)[number];
export const CAL_TROUBLE = ["affected", "clean"] as const;
export type CalTrouble = (typeof CAL_TROUBLE)[number];

/** Notification filters of the history page and the stored statuses each one covers. */
export const CAL_NOTIFICATION_FILTERS = {
  pending: ["queued", "processing", "retry"],
  submitted: ["submitted", "delivered"],
  delivered: ["delivered"],
  failed: ["failed"],
  unknown: ["unknown"],
  missed: ["missed"],
  expired: ["expired"],
  cancelled: ["cancelled"],
  trouble: ["failed", "unknown", "missed", "expired"],
} as const;
export type CalNotificationFilter = keyof typeof CAL_NOTIFICATION_FILTERS;
export const CAL_NOTIFICATION_FILTER_KEYS = Object.keys(CAL_NOTIFICATION_FILTERS) as CalNotificationFilter[];

export function pickOne<T extends string>(value: string | undefined, allowed: readonly T[]): T | null {
  return value !== undefined && (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

/** What a stored reminder is shown as. "Submitted" is provider acceptance only, never delivery. */
export type CalNotificationState = "scheduled" | "pending" | "processing" | "retry" | "submitted" | "delivered" | "failed" | "unconfirmed" | "missed" | "expired" | "cancelled";
export function notificationState(status: string, scheduledFor: string, nowMs: number): CalNotificationState {
  if (status === "queued") return new Date(scheduledFor).getTime() > nowMs ? "scheduled" : "pending";
  if (status === "unknown") return "unconfirmed";
  if (status === "processing" || status === "retry" || status === "submitted" || status === "delivered" || status === "failed"
    || status === "missed" || status === "expired" || status === "cancelled") return status;
  return "pending";
}

export const occurrenceAffected = (o: { failed_count: number; missed_count: number; status: string }) =>
  o.failed_count > 0 || o.missed_count > 0 || o.status === "missed";

// ---- System states of the monitoring page ----
export type CalSystemState = "disabled" | "unconfigured" | "operational" | "failed";
const STALE_MS = 5 * 60 * 1000;

/** A scheduler that is off, or on but has never run, is never shown as operational. */
export function schedulerState(m: { enabled: boolean; lastRunAt: string | null; lastSuccessAt: string | null; failures: number; now: string }): CalSystemState {
  if (!m.enabled) return "disabled";
  if (!m.lastRunAt) return "unconfigured";
  if (m.failures > 0 || !m.lastSuccessAt) return "failed";
  return new Date(m.now).getTime() - new Date(m.lastSuccessAt).getTime() > STALE_MS ? "failed" : "operational";
}

/** Email delivery works only with a connected provider, delivery switched on and a working scheduler. */
export function deliveryState(m: { provider: string; providerReady: boolean; deliveryEnabled: boolean; scheduler: CalSystemState }): CalSystemState {
  if (m.provider === "none" || !m.providerReady) return "unconfigured";
  if (!m.deliveryEnabled) return "disabled";
  return m.scheduler;
}

// ---- Data returned to the pages (database field names kept as they are) ----
type Counts<K extends string> = Record<K, number>;
export type CalStats = Counts<"customers" | "access_paid" | "access_free" | "access_expired" | "opened_only" | "events_total" | "events_new" | "events_upcoming" | "occurrences_active"> & {
  occurrences: Counts<"total" | "acknowledged" | "unacknowledged" | "unacknowledged_affected" | "affected" | "affected_customers" | "cancelled" | "not_eligible">;
  notifications: Counts<"total" | "submitted" | "delivered" | "delivery_reported" | "failed" | "unknown" | "missed" | "expired" | "cancelled" | "pending">;
};

export type CalMonitor = Counts<"occurrences_active" | "events_overdue" | "events_hour" | "events_next_hour" | "scheduled_hour" | "submitted_hour"
  | "submitted_5min" | "waiting" | "retry" | "processing" | "failed_24h" | "unknown_24h" | "open_incidents"> & {
  now: string; hour: string; oldest_ready_at: string | null; provider_ready: boolean;
  config: { scheduler_enabled: boolean; delivery_enabled: boolean; email_provider: string } & Counts<"schedule_batch" | "claim_batch" | "send_concurrency"
    | "run_budget_ms" | "rate_per_minute" | "max_attempts" | "retry_base_seconds" | "lease_seconds">;
  state: { last_run_at: string | null; last_success_at: string | null; last_error: string | null; last_error_at: string | null;
    consecutive_failures: number; last_delivery_at: string | null; rate_blocked_until: string | null };
  hours: Array<{ hour: string; scheduled: number; submitted: number }>;
};

/** paid / free = active access; expired = access ran out; none = the customer only opened the calendar. */
export type CalAccessKind = "paid" | "free" | "expired" | "none";
export type CalCustomerRow = { user_id: string; timezone: string; timezone_source: string; language: string; created_at: string; access: CalAccessKind };
export type CalEventRow = {
  id: string; user_id: string; message: string | null; recipient_name: string; occasion: string; reminder_date: string; reminder_time: string; repeats_annually: boolean;
  next_reminder_at: string | null; current_occurrence_id: string | null; schedule_set_at: string; reminder_count: number;
  last_reminder_at: string | null; created_at: string; updated_at: string;
};
export type CalOccurrence = {
  id: string; event_id: string; user_id: string; occurrence_date: string; timezone: string; first_reminder_at: string; ends_at: string;
  message: string | null; recipient_name: string; occasion: string; status: string; stop_reason: string | null; acknowledged_at: string | null; acknowledged_via: string | null;
  submitted_count: number; failed_count: number; missed_count: number; last_submitted_at: string | null; closed_at: string | null; created_at: string;
  /** Filled only where the page asks for it: reminders with a provider delivery report, and confirmed deliveries. */
  delivery_reported: number | null; delivered: number | null;
};
export type CalNotification = {
  id: string; occurrence_id: string; event_id: string; user_id: string; slot: number; scheduled_for: string; expires_at: string; status: string;
  stop_reason: string | null; attempts: number; processed_at: string | null; submitted_at: string | null; provider: string | null;
  provider_message_id: string | null; delivery_status: string | null; delivery_updated_at: string | null; last_error_kind: string | null;
  last_error: string | null; created_at: string;
  occurrence_status: string | null; acknowledged_at: string | null;
};
export type CalAttempt = {
  notification_id: string; attempt: number; started_at: string; finished_at: string | null; outcome: string | null; provider: string | null;
  provider_message_id: string | null; error_kind: string | null; error: string | null;
};
export type CalIncident = {
  id: string; kind: string; severity: string; status: string; first_seen_at: string; last_seen_at: string; hits: number; detail: string; resolved_at: string | null;
};
export type CalCustomer = {
  userId: string;
  preferences: { timezone: string; timezone_source: string; language: string; created_at: string } | null;
  events: number; events_upcoming: number;
  occurrences: Counts<"total" | "active" | "acknowledged" | "unacknowledged" | "affected" | "submitted">;
  eventRows: CalEventRow[];
};
/** One recorded change of an event's schedule. Times are the customer's local values; null = not applicable. */
export type CalScheduleChange = {
  id: string; change: string; changed_at: string;
  old_date: string | null; old_time: string | null; old_annual: boolean | null; old_timezone: string | null;
  new_date: string | null; new_time: string | null; new_annual: boolean | null; new_timezone: string | null;
};
export type CalEventDetail = { eventId: string; event: CalEventRow | null; changes: CalScheduleChange[] };

/** The customer's reminder text; records from before order 18 fall back to their occasion and recipient. */
export const calText = (r: { message: string | null; occasion: string; recipient_name: string }): string =>
  r.message ?? `${r.occasion} — ${r.recipient_name}`;
export type CalOccurrenceDetail = { occurrence: CalOccurrence; event: CalEventRow | null; notifications: CalNotification[]; attempts: CalAttempt[] };
export type CalGrantRow = { userId: string; email: string | null; granted: boolean };

export const calAdminHead = (title: string) => ({ meta: [
  { title: `${title} — Project Joy Admin` },
  { name: "description", content: `Greeting Calendar administration: ${title}. Staff only.` },
  { property: "og:title", content: `${title} — Project Joy Admin` },
  { property: "og:description", content: `Greeting Calendar administration: ${title}. Staff only.` },
  { property: "og:type", content: "website" },
  { name: "twitter:card", content: "summary" },
  { name: "robots", content: "noindex, nofollow" },
] });
