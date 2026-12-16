// Customer support, stage 8: statistics, live monitoring, operator performance, customer
// satisfaction, alerts, the action history and the settings page, server side. Only reads:
// each is one aggregate computed in the database for the asked period. The caller's right
// is checked before any of these runs (stats.functions.ts).
import { operatorNames } from "./admin.server";
import { estimatedCost } from "./translation-model";
import {
  RETENTION_CATEGORIES,
  type ActionRow, type ActionSource, type ActionsPage, type AlertKind, type AlertLimit, type AlertsPage, type Average, type CleanupRun,
  type Feedback, type MonitorPage, type NowCounts, type OperatorPerf, type RetentionMap, type Satisfaction, type ServiceState,
  type SettingsPage, type StatsPage, type StatWindow, type SupAlert,
} from "./stats-model";
import { SUP_PAGE_SIZE } from "./admin-model";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
async function service(): Promise<Json> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}
const fail = (what: string, error: unknown): never => {
  console.error(`Customer support statistics: ${what} could not be read.`, error);
  throw new Error("unavailable");
};
const num = (value: unknown): number => Number(value ?? 0);
const orNull = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value));
const text = (value: unknown): string | null => (typeof value === "string" && value ? value : null);

const nowCounts = (c: Json): NowCounts => ({
  fresh: num(c?.fresh), active: num(c?.active), waiting: num(c?.waiting), processing: num(c?.processing),
  unassigned: num(c?.unassigned), unanswered: num(c?.unanswered), overdue: num(c?.overdue), aiAnswering: num(c?.ai_answering),
});
const average = (a: Json): Average => ({ n: num(a?.n), seconds: orNull(a?.seconds) });

export async function loadStats(window: StatWindow): Promise<StatsPage> {
  const db = await service();
  const { data, error } = await db.rpc("support_stats", { _from: window.from, _to: window.to });
  if (error || !data) fail("statistics", error);
  const d = data as Json;
  const prices = await Promise.all([
    db.from("support_ai_settings").select("price_currency").maybeSingle(),
    db.from("support_translation_settings").select("price_per_million, price_currency").maybeSingle(),
  ]);
  const trPrice = orNull(prices[1].data?.price_per_million);
  const assist: Record<string, number> = {};
  for (const [status, count] of Object.entries((d.assist ?? {}) as Record<string, unknown>)) assist[status] = num(count);
  return {
    window, now: nowCounts(d.now), total: num(d.total), doneNow: num(d.done_now), created: num(d.created), completed: num(d.completed),
    firstResponse: average(d.first_response), resolution: average(d.resolution),
    aiResolved: num(d.ai_resolved), aiEscalated: num(d.ai_escalated), reopened: num(d.reopened),
    ai: { paid: num(d.ai?.paid), failures: num(d.ai?.failures), cost: orNull(d.ai?.cost), reported: orNull(d.ai?.cost_reported), currency: prices[0].data?.price_currency ?? null },
    translation: {
      chars: num(d.translation?.chars), requests: num(d.translation?.requests), failures: num(d.translation?.failures),
      cost: estimatedCost(num(d.translation?.chars), trPrice), currency: prices[1].data?.price_currency ?? null,
    },
    assist, ratings: { n: num(d.ratings?.n), avg: orNull(d.ratings?.avg) },
    operators: { active: num(d.operators?.active), available: num(d.operators?.available) },
    byOperator: ((d.by_operator ?? []) as Json[]).map((o) => ({ userId: String(o.user_id), name: String(o.name ?? ""), active: o.active === true, assigned: num(o.assigned) })),
  };
}

const serviceState = (s: Json): ServiceState => ({
  on: s?.on === true, pausedUntil: text(s?.paused_until), lastErrorAt: text(s?.last_error_at), lastErrorCode: text(s?.last_error_code),
});

export async function loadMonitor(): Promise<MonitorPage> {
  const { data, error } = await (await service()).rpc("support_monitor");
  if (error || !data) fail("monitoring", error);
  const d = data as Json;
  const waiting = (d.waiting ?? []) as Json[];
  const names = await operatorNames(waiting.map((w) => w.assigned_to));
  return {
    at: String(d.at), now: nowCounts(d.now), overdueMinutes: num(d.overdue_minutes),
    operators: ((d.operators ?? []) as Json[]).map((o) => ({
      userId: String(o.user_id), name: String(o.name ?? ""), jobTitle: text(o.job_title), availability: String(o.availability ?? "offline"),
      connected: o.connected === true, load: num(o.load), limit: num(o.limit), unanswered: num(o.unanswered),
    })),
    waiting: waiting.map((w) => ({
      id: String(w.id), reference: String(w.reference), priority: String(w.priority ?? "normal"), section: text(w.section),
      assignedTo: text(w.assigned_to), assigneeName: w.assigned_to ? names.get(w.assigned_to) ?? null : null, since: String(w.since),
    })),
    assist: { pending: num(d.assist?.pending), active: num(d.assist?.active) },
    ai: { ...serviceState(d.ai), running: num(d.ai?.running) },
    translation: { ...serviceState(d.translation), pending: num(d.translation?.pending) },
  };
}

const perf = (o: Json): OperatorPerf => ({
  userId: String(o.user_id), name: String(o.name ?? ""), employeeName: String(o.employee_name ?? ""), jobTitle: text(o.job_title), active: o.active === true,
  assigned: num(o.assigned), transferred: num(o.transferred), completed: num(o.completed), resolutionSeconds: orNull(o.resolution_seconds),
  firstN: num(o.first_n), firstSeconds: orNull(o.first_seconds), unanswered: num(o.unanswered), activeNow: num(o.active_now), reopened: num(o.reopened),
  ratings: num(o.ratings), ratingAvg: num(o.ratings) > 0 ? orNull(o.rating_avg) : null, assistRequested: num(o.assist_requested), assistHeld: num(o.assist_held),
});

export async function loadPerformance(window: StatWindow, operator: string | null): Promise<OperatorPerf[]> {
  const { data, error } = await (await service()).rpc("support_operator_stats", { _from: window.from, _to: window.to, _operator: operator });
  if (error || !data) fail("operator performance", error);
  return ((data ?? []) as Json[]).map(perf);
}

export async function loadSatisfaction(window: StatWindow, operator: string | null, page: number): Promise<Satisfaction> {
  const { data, error } = await (await service()).rpc("support_satisfaction", {
    _from: window.from, _to: window.to, _operator: operator, _limit: SUP_PAGE_SIZE + 1, _offset: (page - 1) * SUP_PAGE_SIZE,
  });
  if (error || !data) fail("customer satisfaction", error);
  const d = data as Json;
  const all = (d.rows ?? []) as Json[];
  const names = await operatorNames(all.map((r) => r.operator_id));
  const dist: Record<string, number> = {};
  for (const [rating, count] of Object.entries((d.dist ?? {}) as Record<string, unknown>)) dist[rating] = num(count);
  return {
    window, n: num(d.n), avg: num(d.n) > 0 ? orNull(d.avg) : null, dist, completed: num(d.completed), unrated: num(d.unrated), page,
    hasMore: all.length > SUP_PAGE_SIZE,
    rows: all.slice(0, SUP_PAGE_SIZE).map((r): Feedback => ({
      id: String(r.id), requestId: String(r.request_id), reference: String(r.reference), rating: num(r.rating), comment: text(r.comment), at: String(r.created_at),
      operatorId: text(r.operator_id), operatorName: r.operator_id ? names.get(r.operator_id) ?? null : null, aiOnly: r.ai_only === true, earlier: num(r.earlier),
    })),
  };
}

const ALERT_KINDS: readonly AlertKind[] = ["overdue", "unanswered", "no_operators", "workload", "ai_failure", "translation_failure", "no_price", "spending", "errors"];

/** The alerts that apply right now. Computed from the present state on every read; nothing is stored or sent. */
export async function loadAlerts(): Promise<AlertsPage> {
  const db = await service();
  const { data, error } = await db.rpc("support_alerts");
  if (error || !Array.isArray(data)) fail("alerts", error);
  const rows = (data as Json[]).filter((a) => ALERT_KINDS.includes(a.kind));
  const names = await operatorNames(rows.flatMap((a) => ((a.requests ?? []) as Json[]).map((r) => r.assigned_to)));
  const setting = await db.from("support_monitor_settings").select("email_enabled").maybeSingle();
  const price = await db.from("support_ai_settings").select("price_currency").maybeSingle();
  return {
    emailEnabled: setting.data?.email_enabled === true, currency: price.data?.price_currency ?? null,
    alerts: rows.map((a): SupAlert => ({
      kind: a.kind as AlertKind, level: a.level === "bad" ? "bad" : "warn", count: orNull(a.count),
      requests: ((a.requests ?? []) as Json[]).map((r) => ({
        id: String(r.id), reference: String(r.reference), since: String(r.since), assigneeName: r.assigned_to ? names.get(r.assigned_to) ?? null : null,
      })),
      operators: ((a.operators ?? []) as Json[]).map((o) => ({ userId: String(o.user_id), name: String(o.name ?? ""), load: num(o.load), limit: num(o.limit) })),
      limits: ((a.limits ?? []) as Json[]).map((l): AlertLimit => ({
        service: l.service === "translation" ? "translation" : "ai", period: l.period === "month" ? "month" : "day",
        unit: l.unit === "money" ? "money" : l.unit === "chars" ? "chars" : "requests", used: num(l.used), limit: num(l.limit),
      })),
      code: text(a.code), at: text(a.at), pausedUntil: text(a.paused_until), threshold: orNull(a.threshold),
      detail: a.kind === "errors" ? { cleanupRuns: num(a.cleanup_runs), cleanupFiles: num(a.cleanup_files), aiExpired: num(a.ai_expired) } : null,
    })),
  };
}

const SOURCES: readonly string[] = ["status", "assignment", "operator", "settings", "assist"];

export async function loadActions(source: ActionSource, page: number): Promise<ActionsPage> {
  const { data, error } = await (await service()).rpc("support_action_log", { _source: source, _limit: SUP_PAGE_SIZE, _offset: (page - 1) * SUP_PAGE_SIZE });
  if (error || !Array.isArray(data)) fail("action history", error);
  const all = (data as Json[]).filter((a) => SOURCES.includes(a.source));
  const names = await operatorNames(all.flatMap((a) => [a.actor_id, a.detail?.from, a.detail?.to, a.detail?.operator]));
  const named = (id: unknown): string | null => (typeof id === "string" ? names.get(id) ?? null : null);
  return {
    page, hasMore: all.length > SUP_PAGE_SIZE,
    rows: all.slice(0, SUP_PAGE_SIZE).map((a): ActionRow => ({
      id: `${a.source}-${a.id}`, source: a.source, at: String(a.at), action: String(a.action ?? ""), actorType: String(a.actor_type ?? "system"),
      actorId: text(a.actor_id), actorName: named(a.actor_id), requestId: text(a.request_id), reference: text(a.reference),
      fromName: named(a.detail?.from), toName: named(a.detail?.to), operatorName: named(a.detail?.operator),
      entity: text(a.detail?.entity), sessionId: text(a.detail?.session),
    })),
  };
}

export async function loadSettingsPage(): Promise<SettingsPage> {
  const db = await service();
  const [settings, retention, runs, pending, failed, held] = await Promise.all([
    db.from("support_monitor_settings").select("*").maybeSingle(),
    db.from("support_retention_settings").select("category, days"),
    db.from("support_cleanup_runs").select("id, started_at, finished_at, status, counts, files_deleted, files_failed, error").order("started_at", { ascending: false }).limit(10),
    db.from("support_cleanup_files").select("id", { count: "exact", head: true }).eq("status", "pending"),
    db.from("support_cleanup_files").select("id", { count: "exact", head: true }).eq("status", "failed"),
    db.from("support_requests").select("id", { count: "exact", head: true }).eq("retention_hold", true),
  ]);
  if (settings.error || !settings.data || retention.error || runs.error) fail("settings", settings.error ?? retention.error ?? runs.error);
  const s = settings.data as Json;
  const map = Object.fromEntries(RETENTION_CATEGORIES.map((c) => [c, null])) as RetentionMap;
  for (const row of (retention.data ?? []) as Array<{ category: string; days: number | null }>) {
    if ((RETENTION_CATEGORIES as readonly string[]).includes(row.category)) map[row.category as keyof RetentionMap] = row.days;
  }
  return {
    settings: {
      overdueMinutes: num(s.overdue_minutes), workloadThreshold: num(s.workload_threshold), spendWarnPercent: num(s.spend_warn_percent),
      cleanupBatch: num(s.cleanup_batch), emailTo: text(s.email_to),
      alertUnanswered: s.alert_unanswered === true, alertNoOperators: s.alert_no_operators === true, alertWorkload: s.alert_workload === true,
      alertFailures: s.alert_failures === true, alertSpending: s.alert_spending === true, alertErrors: s.alert_errors === true,
    },
    retention: map, cleanupEnabled: s.cleanup_enabled === true, emailEnabled: s.email_enabled === true,
    runs: ((runs.data ?? []) as Json[]).map((r): CleanupRun => ({
      id: String(r.id), startedAt: String(r.started_at), finishedAt: text(r.finished_at), status: String(r.status),
      counts: Object.fromEntries(Object.entries((r.counts ?? {}) as Record<string, unknown>).map(([k, v]) => [k, num(v)])),
      filesDeleted: num(r.files_deleted), filesFailed: num(r.files_failed), error: text(r.error),
    })),
    filesPending: pending.count ?? 0, filesFailed: failed.count ?? 0, protectedRequests: held.count ?? 0,
  };
}
