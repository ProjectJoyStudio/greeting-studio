// Greeting Calendar administration: landing page, General Statistics and
// Real-Time Monitoring. Read-only; all numbers come from the database.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Activity, AlertTriangle, BarChart3, BellOff, History, KeyRound, RefreshCw, Settings, ShieldCheck, Users } from "lucide-react";
import { deliveryState, schedulerState, type CalGrantRow, type CalMonitor, type CalSystemState } from "@/lib/greeting-calendar/admin-model";
import {
  loadCalendarGrantsFn, loadCalendarMonitorFn, loadCalendarStatsFn, loadMyCalendarAdminRights, setCalendarGrantFn,
} from "@/lib/greeting-calendar/admin.functions";
import {
  Badge, F, Fields, Loaded, RangeBar, Shell, Tile, card, fmt, hint, periodOf, tiles, useBounds, useCal, useCalQuery, type PageProps, type Tr,
} from "./shared";

const navCard = `${card} flex h-full items-start gap-3 transition hover:border-primary/60`;

function NavCard({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return (
    <div className={navCard}>
      <span className="shrink-0 rounded-lg bg-primary/10 p-2 text-primary">{icon}</span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-foreground">{title}</span>
        <span className={`${hint} mt-0.5 block`}>{text}</span>
      </span>
    </div>
  );
}

export function CalendarAdminHome() {
  const { t } = useCal();
  const loadRights = useServerFn(loadMyCalendarAdminRights);
  const [rights, setRights] = useState<{ allowed: boolean; superAdmin: boolean } | null>(null);
  useEffect(() => {
    let active = true;
    void loadRights().then((r) => { if (active) setRights(r); }).catch(() => { if (active) setRights({ allowed: false, superAdmin: false }); });
    return () => { active = false; };
  }, [loadRights]);
  const icon = "h-5 w-5";
  return (
    <Shell t={t} title={t("title")} intro={t("intro")} back={null}>
      {rights === null && <p className={hint}>{t("loading")}</p>}
      {rights && !rights.allowed && <p role="alert" className={`${card} text-sm text-destructive`}>{t("forbidden")}</p>}
      {rights?.allowed && (
        <nav aria-label={t("title")} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Link to="/admin/greeting-calendar/statistics"><NavCard icon={<BarChart3 className={icon} />} title={t("nav_statistics")} text={t("nav_statistics_text")} /></Link>
          <Link to="/admin/greeting-calendar/monitoring"><NavCard icon={<Activity className={icon} />} title={t("nav_monitoring")} text={t("nav_monitoring_text")} /></Link>
          <Link to="/admin/greeting-calendar/customers"><NavCard icon={<Users className={icon} />} title={t("nav_customers")} text={t("nav_customers_text")} /></Link>
          <Link to="/admin/greeting-calendar/failures"><NavCard icon={<AlertTriangle className={icon} />} title={t("nav_failures")} text={t("nav_failures_text")} /></Link>
          <Link to="/admin/greeting-calendar/unacknowledged"><NavCard icon={<BellOff className={icon} />} title={t("nav_unacknowledged")} text={t("nav_unacknowledged_text")} /></Link>
          <Link to="/admin/greeting-calendar/notifications"><NavCard icon={<History className={icon} />} title={t("nav_notifications")} text={t("nav_notifications_text")} /></Link>
          <Link to="/admin/greeting-calendar/access"><NavCard icon={<KeyRound className={icon} />} title={t("nav_access")} text={t("nav_access_text")} /></Link>
          <Link to="/admin/greeting-calendar/settings"><NavCard icon={<Settings className={icon} />} title={t("nav_settings")} text={t("nav_settings_text")} /></Link>
        </nav>
      )}
      {rights?.superAdmin && <Permissions t={t} />}
    </Shell>
  );
}

function Permissions({ t }: { t: Tr }) {
  const load = useServerFn(loadCalendarGrantsFn);
  const change = useServerFn(setCalendarGrantFn);
  const [rows, setRows] = useState<CalGrantRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const reload = useCallback(async () => {
    try {
      const result = await load();
      setRows(result.ok ? result.rows : null);
      setFailed(!result.ok);
    } catch {
      setRows(null);
      setFailed(true);
    }
  }, [load]);
  useEffect(() => { void reload(); }, [reload]);
  async function toggle(userId: string, grant: boolean) {
    setPending(true);
    let ok = false;
    try { ok = (await change({ data: { userId, grant } })).ok; } catch { ok = false; }
    // The ticks always show what is stored, never what was clicked.
    await reload();
    if (!ok) setFailed(true);
    setPending(false);
  }
  return (
    <section className={card}>
      <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground"><ShieldCheck className="h-4 w-4" /> {t("perm_title")}</h2>
      <p className={`${hint} mt-1`}>{t("perm_hint")}</p>
      {failed && <p role="alert" className="mt-2 text-xs text-destructive">{t("unavailable")}</p>}
      {rows && rows.length === 0 && <p className={`${hint} mt-2`}>{t("perm_none")}</p>}
      {rows && rows.length > 0 && (
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {rows.map((r) => (
            <li key={r.userId} className="rounded-lg border border-border/60 bg-background px-3 py-2">
              <p className="truncate text-xs font-medium text-foreground">{r.email ?? r.userId}</p>
              <label className="mt-2 flex items-center gap-1.5 text-xs text-foreground">
                <input type="checkbox" checked={r.granted} disabled={pending} onChange={(e) => void toggle(r.userId, e.target.checked)} />
                {t("perm_name")}
              </label>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const heading = "text-sm font-semibold text-foreground";

export function CalendarStatisticsPage({ search, setSearch }: PageProps) {
  const { t } = useCal();
  const bounds = useBounds(search, "month");
  const load = useServerFn(loadCalendarStatsFn);
  const q = useCalQuery(["stats", bounds.from, bounds.to], () => load({ data: { from: bounds.from, to: bounds.to } }));
  const period = periodOf(search, "month");
  return (
    <Shell t={t} title={t("nav_statistics")} intro={t("stats_intro")}>
      <RangeBar t={t} search={search} setSearch={setSearch} fallback="month" />
      <Loaded q={q} t={t}>
        {(s) => (
          <div className="space-y-5">
            <section className="space-y-2">
              <h2 className={heading}>{t("stats_now")}</h2>
              <div className={tiles}>
                <Link to="/admin/greeting-calendar/customers" search={{ view: "customers" }}>
                  <Tile label={t("st_customers")} value={s.customers} note={`${t("st_opened_only")}: ${s.opened_only}`} />
                </Link>
                <Tile label={t("st_access_paid")} value={s.access_paid} />
                <Tile label={t("st_access_free")} value={s.access_free} note={`${t("st_access_expired")}: ${s.access_expired}`} />
                <Link to="/admin/greeting-calendar/customers" search={{ view: "events" }}>
                  <Tile label={t("st_events")} value={s.events_total} note={`${t("st_events_new")}: ${s.events_new}`} />
                </Link>
                <Link to="/admin/greeting-calendar/customers" search={{ view: "events", status: "upcoming" }}><Tile label={t("st_upcoming")} value={s.events_upcoming} /></Link>
                <Link to="/admin/greeting-calendar/customers" search={{ view: "occurrences", status: "active" }}><Tile label={t("st_active")} value={s.occurrences_active} /></Link>
              </div>
            </section>
            <section className="space-y-2">
              <h2 className={heading}>{t("stats_occurrences")}</h2>
              <p className={hint}>{t("stats_occurrences_hint")}</p>
              <div className={tiles}>
                <Link to="/admin/greeting-calendar/customers" search={{ view: "occurrences", ...period }}><Tile label={t("st_occurrences")} value={s.occurrences.total} /></Link>
                <Link to="/admin/greeting-calendar/customers" search={{ view: "occurrences", status: "acknowledged", ...period }}>
                  <Tile label={t("st_acknowledged")} value={s.occurrences.acknowledged} />
                </Link>
                <Link to="/admin/greeting-calendar/unacknowledged" search={period}>
                  <Tile label={t("st_unacknowledged")} value={s.occurrences.unacknowledged} note={`${t("st_unack_affected")}: ${s.occurrences.unacknowledged_affected}`} />
                </Link>
                <Link to="/admin/greeting-calendar/failures" search={period}>
                  <Tile label={t("st_affected")} value={s.occurrences.affected} tone={s.occurrences.affected > 0 ? "bad" : undefined}
                    note={`${t("st_affected_customers")}: ${s.occurrences.affected_customers}`} />
                </Link>
              </div>
            </section>
            <section className="space-y-2">
              <h2 className={heading}>{t("stats_notifications")}</h2>
              <p className={hint}>{t("stats_notifications_hint")}</p>
              <div className={tiles}>
                <Link to="/admin/greeting-calendar/notifications" search={{ status: "submitted", ...period }}><Tile label={t("st_submitted")} value={s.notifications.submitted} /></Link>
                <Link to="/admin/greeting-calendar/notifications" search={{ status: "delivered", ...period }}>
                  <Tile label={t("st_delivered")} value={s.notifications.delivery_reported > 0 ? s.notifications.delivered : "—"}
                    note={s.notifications.delivery_reported > 0 ? undefined : t("delivery_na")} />
                </Link>
                <Link to="/admin/greeting-calendar/notifications" search={{ status: "failed", ...period }}>
                  <Tile label={t("st_failed")} value={s.notifications.failed} tone={s.notifications.failed > 0 ? "bad" : undefined} />
                </Link>
                <Link to="/admin/greeting-calendar/notifications" search={{ status: "unknown", ...period }}>
                  <Tile label={t("st_unknown")} value={s.notifications.unknown} tone={s.notifications.unknown > 0 ? "warn" : undefined} />
                </Link>
                <Link to="/admin/greeting-calendar/notifications" search={{ status: "missed", ...period }}><Tile label={t("st_missed")} value={s.notifications.missed} /></Link>
                <Link to="/admin/greeting-calendar/notifications" search={{ status: "expired", ...period }}><Tile label={t("st_expired")} value={s.notifications.expired} /></Link>
                <Link to="/admin/greeting-calendar/notifications" search={{ status: "pending", ...period }}><Tile label={t("st_pending")} value={s.notifications.pending} /></Link>
                <Link to="/admin/greeting-calendar/notifications" search={{ status: "cancelled", ...period }}><Tile label={t("st_cancelled")} value={s.notifications.cancelled} /></Link>
              </div>
            </section>
          </div>
        )}
      </Loaded>
    </Shell>
  );
}

const stateTone = (state: CalSystemState) => (state === "operational" ? "good" : state === "failed" ? "bad" : state === "unconfigured" ? "warn" : "muted");

function minutes(fromIso: string | null, nowIso: string): number | null {
  return fromIso ? Math.max(0, Math.round((new Date(nowIso).getTime() - new Date(fromIso).getTime()) / 60000)) : null;
}

function HourChart({ m, t, lang }: { m: CalMonitor; t: Tr; lang: string }) {
  const top = Math.max(1, ...m.hours.map((h) => Math.max(h.scheduled, h.submitted)));
  const label = (iso: string) => new Intl.DateTimeFormat(lang, { hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
  return (
    <section className={card}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className={heading}>{t("chart_title")}</h2>
        <p className="flex items-center gap-3 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-muted-foreground/40" /> {t("chart_scheduled")}</span>
          <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-primary" /> {t("chart_submitted")}</span>
        </p>
      </div>
      <ol className="mt-3 flex h-28 items-end gap-1" aria-label={t("chart_title")}>
        {m.hours.map((h) => (
          <li key={h.hour} className="flex h-full min-w-0 flex-1 flex-col justify-end" title={`${label(h.hour)} · ${t("chart_scheduled")}: ${h.scheduled} · ${t("chart_submitted")}: ${h.submitted}`}>
            <div className="flex flex-1 items-end gap-0.5">
              <span className="w-1/2 rounded-t-sm bg-muted-foreground/40" style={{ height: `${(h.scheduled / top) * 100}%`, minHeight: h.scheduled ? 2 : 0 }} />
              <span className="w-1/2 rounded-t-sm bg-primary" style={{ height: `${(h.submitted / top) * 100}%`, minHeight: h.submitted ? 2 : 0 }} />
            </div>
            <span className="mt-1 truncate text-center text-[9px] text-muted-foreground">{label(h.hour)}</span>
            <span className="sr-only">{t("chart_scheduled")}: {h.scheduled}; {t("chart_submitted")}: {h.submitted}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function CalendarMonitoringPage() {
  const { t, lang } = useCal();
  const load = useServerFn(loadCalendarMonitorFn);
  // Refreshed every 30 seconds only while this page is open and its tab is visible.
  const q = useCalQuery(["monitor"], () => load(), { refreshMs: 30_000 });
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (
    <Shell t={t} title={t("nav_monitoring")} intro={t("mon_intro")}
      actions={(
        <button type="button" disabled={q.isFetching} onClick={() => void q.refetch()}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border/60 bg-background px-3 py-2 text-xs text-foreground disabled:opacity-50">
          <RefreshCw className={`h-3.5 w-3.5 ${q.isFetching ? "animate-spin" : ""}`} /> <span>{t("refresh")}</span>
        </button>
      )}>
      <p className={hint}>
        {t("mon_zone")}: {zone} · {t("mon_updated")}: {q.dataUpdatedAt ? fmt(new Date(q.dataUpdatedAt).toISOString(), lang) : t("na")} · {t("mon_auto")}
      </p>
      <Loaded q={q} t={t}>
        {(m) => {
          const scheduler = schedulerState({
            enabled: m.config.scheduler_enabled, lastRunAt: m.state.last_run_at, lastSuccessAt: m.state.last_success_at,
            failures: m.state.consecutive_failures, now: m.now,
          });
          const delivery = deliveryState({ provider: m.config.email_provider, providerReady: m.provider_ready, deliveryEnabled: m.config.delivery_enabled, scheduler });
          const delay = minutes(m.oldest_ready_at, m.now);
          return (
            <div className="space-y-4">
              <div className="grid gap-3 md:grid-cols-2">
                <section className={card}>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className={heading}>{t("mon_scheduler")}</h2>
                    <Badge tone={stateTone(scheduler)}>{t(`sys_${scheduler}`)}</Badge>
                  </div>
                  <p className={`${hint} mt-1`}>{t(`sys_scheduler_${scheduler}`)}</p>
                  <Fields>
                    <F label={t("mon_last_success")}>{fmt(m.state.last_success_at, lang) ?? t("never")}</F>
                    <F label={t("mon_last_run")}>{fmt(m.state.last_run_at, lang) ?? t("never")}</F>
                    <F label={t("mon_failures")}>{m.state.consecutive_failures}</F>
                    <F label={t("mon_incidents")}>{m.open_incidents}</F>
                  </Fields>
                  {m.state.last_error && <p className="mt-2 break-words text-xs text-destructive">{fmt(m.state.last_error_at, lang)} · {m.state.last_error}</p>}
                </section>
                <section className={card}>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className={heading}>{t("mon_delivery")}</h2>
                    <Badge tone={stateTone(delivery)}>{t(`sys_${delivery}`)}</Badge>
                  </div>
                  <p className={`${hint} mt-1`}>{t(`sys_delivery_${delivery}`)}</p>
                  <Fields>
                    <F label={t("mon_provider")}>{m.config.email_provider === "none" ? t("mon_provider_none") : m.config.email_provider}</F>
                    <F label={t("mon_delivery_switch")}>{t(m.config.delivery_enabled ? "on" : "off")}</F>
                    <F label={t("mon_last_delivery")}>{fmt(m.state.last_delivery_at, lang) ?? t("never")}</F>
                    <F label={t("mon_rate_block")}>{fmt(m.state.rate_blocked_until && m.state.rate_blocked_until > m.now ? m.state.rate_blocked_until : null, lang) ?? t("none")}</F>
                  </Fields>
                </section>
              </div>
              <div className={tiles}>
                <Tile label={t("mon_active")} value={m.occurrences_active} />
                <Tile label={t("mon_events_hour")} value={m.events_hour} />
                <Tile label={t("mon_events_next")} value={m.events_next_hour} />
                <Tile label={t("mon_overdue")} value={m.events_overdue} tone={m.events_overdue > 0 ? "warn" : undefined} note={t("mon_overdue_note")} />
                <Tile label={t("mon_scheduled_hour")} value={m.scheduled_hour} />
                <Tile label={t("mon_submitted_hour")} value={m.submitted_hour} />
                <Tile label={t("mon_waiting")} value={m.waiting} note={`${t("mon_processing")}: ${m.processing}`} />
                <Tile label={t("mon_retry")} value={m.retry} tone={m.retry > 0 ? "warn" : undefined} />
                <Tile label={t("mon_failed")} value={m.failed_24h} tone={m.failed_24h > 0 ? "bad" : undefined} note={t("mon_24h")} />
                <Tile label={t("mon_unknown")} value={m.unknown_24h} tone={m.unknown_24h > 0 ? "warn" : undefined} note={t("mon_24h")} />
                <Tile label={t("mon_speed")} value={(m.submitted_5min / 5).toFixed(1)} note={t("mon_speed_note")} />
                <Tile label={t("mon_delay")} value={delay === null ? "—" : `${delay} ${t("min")}`} tone={delay !== null && delay >= 10 ? "bad" : undefined}
                  note={m.oldest_ready_at ? `${t("mon_oldest")}: ${fmt(m.oldest_ready_at, lang)}` : t("mon_no_pending")} />
              </div>
              <HourChart m={m} t={t} lang={lang} />
              <section className={card}>
                <h2 className={heading}>{t("mon_limits")}</h2>
                <Fields>
                  <F label={t("lim_rate")}>{m.config.rate_per_minute}</F>
                  <F label={t("lim_concurrency")}>{m.config.send_concurrency}</F>
                  <F label={t("lim_claim")}>{m.config.claim_batch}</F>
                  <F label={t("lim_schedule")}>{m.config.schedule_batch}</F>
                  <F label={t("lim_attempts")}>{m.config.max_attempts}</F>
                  <F label={t("lim_retry")}>{m.config.retry_base_seconds}</F>
                  <F label={t("lim_lease")}>{m.config.lease_seconds}</F>
                  <F label={t("lim_budget")}>{m.config.run_budget_ms}</F>
                </Fields>
                <p className={`${hint} mt-2`}>{t("mon_limits_note")}</p>
              </section>
            </div>
          );
        }}
      </Loaded>
    </Shell>
  );
}
