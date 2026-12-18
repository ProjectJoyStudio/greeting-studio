// AI Content Marking Management: landing page, General Statistics and Real-Time Monitoring.
// Read-only; every number comes from the database.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Activity, AlertTriangle, BarChart3, Cpu, History, Lock, RefreshCw, Settings, ShieldCheck, Wallet } from "lucide-react";
import type { MarkGrantRow, MarkState } from "@/lib/content-marking/admin-model";
import { loadMarkGrantsFn, loadMarkMonitorFn, loadMarkStatsFn, setMarkGrantFn } from "@/lib/content-marking/admin.functions";
import {
  F, Fields, Loaded, RangeBar, Shell, StateBadge, Table, Tile, card, coded, duration, fmt, heading, hint, plainButton, td, tiles,
  useBounds, useMark, useMarkQuery, useMarkRights, type PageProps, type Tr,
} from "./shared";

function NavCard({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return (
    <div className={`${card} flex h-full items-start gap-3 transition hover:border-primary/60`}>
      <span className="shrink-0 rounded-lg bg-primary/10 p-2 text-primary">{icon}</span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-foreground">{title}</span>
        <span className={`${hint} mt-0.5 block`}>{text}</span>
      </span>
    </div>
  );
}

export function MarkingAdminHome() {
  const { t } = useMark();
  const rights = useMarkRights();
  const icon = "h-5 w-5";
  return (
    <Shell t={t} title={t("title")} intro={t("intro")} back={null}>
      {rights === null && <p className={hint}>{t("loading")}</p>}
      {rights && !rights.view && <p role="alert" className={`${card} text-sm text-destructive`}>{t("forbidden")}</p>}
      {rights?.view && (
        <>
          <p className={`${card} flex items-start gap-2 text-xs text-muted-foreground`}><Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {t("locked_note")}</p>
          <nav aria-label={t("title")} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Link to="/admin/content-marking/statistics"><NavCard icon={<BarChart3 className={icon} />} title={t("nav_statistics")} text={t("nav_statistics_text")} /></Link>
            <Link to="/admin/content-marking/monitoring"><NavCard icon={<Activity className={icon} />} title={t("nav_monitoring")} text={t("nav_monitoring_text")} /></Link>
            <Link to="/admin/content-marking/settings"><NavCard icon={<Settings className={icon} />} title={t("nav_settings")} text={t("nav_settings_text")} /></Link>
            <Link to="/admin/content-marking/engines"><NavCard icon={<Cpu className={icon} />} title={t("nav_engines")} text={t("nav_engines_text")} /></Link>
            <Link to="/admin/content-marking/expenses"><NavCard icon={<Wallet className={icon} />} title={t("nav_expenses")} text={t("nav_expenses_text")} /></Link>
            <Link to="/admin/content-marking/history"><NavCard icon={<History className={icon} />} title={t("nav_history")} text={t("nav_history_text")} /></Link>
            <Link to="/admin/content-marking/failures"><NavCard icon={<AlertTriangle className={icon} />} title={t("nav_failures")} text={t("nav_failures_text")} /></Link>
            <Link to="/admin/content-marking/security"><NavCard icon={<ShieldCheck className={icon} />} title={t("nav_security")} text={t("nav_security_text")} /></Link>
          </nav>
        </>
      )}
      {rights?.superAdmin && <Permissions t={t} />}
    </Shell>
  );
}

function Permissions({ t }: { t: Tr }) {
  const load = useServerFn(loadMarkGrantsFn);
  const change = useServerFn(setMarkGrantFn);
  const [rows, setRows] = useState<MarkGrantRow[] | null>(null);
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
      <h2 className={`flex items-center gap-1.5 ${heading}`}><ShieldCheck className="h-4 w-4" /> {t("perm_title")}</h2>
      <p className={`${hint} mt-1 max-w-3xl`}>{t("perm_hint")}</p>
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

export function MarkingStatisticsPage({ search, setSearch }: PageProps) {
  const { t } = useMark();
  const bounds = useBounds(search, "month");
  const load = useServerFn(loadMarkStatsFn);
  const q = useMarkQuery(["stats", bounds.from, bounds.to], () => load({ data: { from: bounds.from, to: bounds.to } }));
  const period = { range: bounds.range, ...(bounds.range === "custom" && search.from ? { from: search.from } : {}), ...(bounds.range === "custom" && search.to ? { to: search.to } : {}) };
  return (
    <Shell t={t} title={t("nav_statistics")} intro={t("stats_intro")}>
      <RangeBar t={t} search={search} setSearch={setSearch} fallback="month" />
      <Loaded q={q} t={t}>
        {(s) => (
          <div className="space-y-5">
            <section className="space-y-2">
              <h2 className={heading}>{t("stats_files")}</h2>
              <div className={tiles}>
                <Link to="/admin/content-marking/history" search={period}><Tile label={t("st_total")} value={s.total} note={`${t("st_processed")}: ${s.processed}`} /></Link>
                <Link to="/admin/content-marking/history" search={{ ...period, status: "verified" }}><Tile label={t("st_verified")} value={s.verified} /></Link>
                <Link to="/admin/content-marking/history" search={{ ...period, status: "pending" }}><Tile label={t("st_pending")} value={s.pending} /></Link>
                <Link to="/admin/content-marking/history" search={{ ...period, status: "failed" }}><Tile label={t("st_failed")} value={s.failed} tone={s.failed > 0 ? "bad" : undefined} /></Link>
                <Link to="/admin/content-marking/history" search={{ ...period, status: "needs_review" }}>
                  <Tile label={t("st_blocked")} value={s.needs_review + s.origin_pending + s.applied} note={t("st_blocked_note")} tone={s.needs_review + s.origin_pending + s.applied > 0 ? "warn" : undefined} />
                </Link>
                <Link to="/admin/content-marking/history" search={{ ...period, status: "not_required" }}><Tile label={t("st_not_required")} value={s.not_required} /></Link>
              </div>
            </section>
            <section className="space-y-2">
              <h2 className={heading}>{t("stats_who")}</h2>
              <p className={hint}>{t("stats_who_hint")}</p>
              <div className={tiles}>
                <Tile label={t("st_by_provider")} value={s.by_provider} />
                <Tile label={t("st_by_pj")} value={s.by_project_joy} note={s.by_service > 0 ? `${t("st_by_service")}: ${s.by_service}` : undefined} />
              </div>
            </section>
            <section className="space-y-2">
              <h2 className={heading}>{t("stats_channels")}</h2>
              <p className={hint}>{t("stats_channels_hint")}</p>
              <div className={tiles}>
                <Tile label={t("ch_visible")} value={s.visible} />
                <Tile label={t("ch_watermark")} value={s.watermark} />
                <Tile label={t("ch_credentials")} value={s.credentials} />
              </div>
            </section>
            <section className="space-y-2">
              <h2 className={heading}>{t("stats_groups")}</h2>
              {s.groups.length === 0 ? <p className={`${card} ${hint}`}>{t("empty")}</p> : (
                <Table head={[t("product"), t("media"), t("st_total"), t("st_verified"), t("st_pending"), t("st_failed"), t("st_blocked"), t("st_not_required")]}>
                  {s.groups.map((g) => (
                    <tr key={`${g.product}:${g.media}`}>
                      <td className={td}>
                        <Link to="/admin/content-marking/history" search={{ ...period, product: g.product, media: g.media }} className="text-primary underline-offset-4 hover:underline">
                          {coded(t, "product", g.product)}
                        </Link>
                      </td>
                      <td className={td}>{coded(t, "media", g.media)}</td>
                      <td className={td}>{g.total}</td><td className={td}>{g.verified}</td><td className={td}>{g.pending}</td>
                      <td className={td}>{g.failed}</td><td className={td}>{g.held}</td><td className={td}>{g.not_required}</td>
                    </tr>
                  ))}
                </Table>
              )}
            </section>
          </div>
        )}
      </Loaded>
    </Shell>
  );
}

const REFRESH_MS = 30_000;

export function MarkingMonitoringPage() {
  const { t, lang } = useMark();
  const load = useServerFn(loadMarkMonitorFn);
  const q = useMarkQuery(["monitor"], () => load(), { refreshMs: REFRESH_MS });
  const updated = q.dataUpdatedAt ? fmt(new Date(q.dataUpdatedAt).toISOString(), lang) : null;
  return (
    <Shell t={t} title={t("nav_monitoring")} intro={t("mon_intro")}
      actions={(
        <button type="button" className={`${plainButton} inline-flex items-center gap-1.5`} disabled={q.isFetching} onClick={() => void q.refetch()}>
          <RefreshCw className={`h-3.5 w-3.5 ${q.isFetching ? "animate-spin" : ""}`} /> {t("refresh")}
        </button>
      )}>
      <p className={hint}>{t("mon_auto")}{updated ? ` · ${t("mon_updated")}: ${updated}` : ""}</p>
      <Loaded q={q} t={t}>
        {(m) => {
          const off: MarkState = "disabled";
          const worker: MarkState = m.workerConfigured ? "unverified" : "unavailable";
          return (
            <div className="space-y-5">
              <section className="space-y-2">
                <h2 className={heading}>{t("mon_queue")}</h2>
                <div className={tiles}>
                  <Tile label={t("job_queued")} value={m.jobs.queued} note={m.jobs.oldest_queued ? `${t("mon_oldest")}: ${fmt(m.jobs.oldest_queued, lang)}` : undefined} />
                  <Tile label={t("job_running")} value={m.jobs.running} note={m.jobs.stalled > 0 ? `${t("mon_stalled")}: ${m.jobs.stalled}` : undefined} tone={m.jobs.stalled > 0 ? "warn" : undefined} />
                  <Tile label={t("job_delayed")} value={m.jobs.delayed} note={t("mon_delayed_note")} tone={m.jobs.delayed > 0 ? "warn" : undefined} />
                  <Link to="/admin/content-marking/failures"><Tile label={t("job_failed")} value={m.jobs.failed} tone={m.jobs.failed > 0 ? "bad" : undefined} /></Link>
                  <Tile label={t("mon_done_24h")} value={m.jobs.done_24h} />
                </div>
              </section>
              <section className="space-y-2">
                <h2 className={heading}>{t("mon_split")}</h2>
                <p className={hint}>{t("mon_split_hint")}</p>
                <div className={tiles}>
                  <Tile label={t("mon_requested")} value={m.jobs.requested} />
                  <Link to="/admin/content-marking/failures" search={{ view: "backlog" }}><Tile label={t("mon_backlog")} value={m.backlog} /></Link>
                  <Tile label={t("mon_in_batches")} value={m.jobs.in_batches} note={`${t("mon_batches_running")}: ${m.batches_running} · ${t("mon_batches_paused")}: ${m.batches_paused}`} />
                </div>
              </section>
              <section className="space-y-2">
                <h2 className={heading}>{t("mon_processing")}</h2>
                <div className={tiles}>
                  <Tile label={t("mon_rec_processing")} value={m.records.processing} note={`${t("mon_rec_pending")}: ${m.records.pending}`} />
                  <Tile label={t("mon_finished_24h")} value={m.records.finished_24h} note={`${t("job_failed")}: ${m.records.failed_24h}`} />
                  <Tile label={t("mon_avg")} value={duration(m.records.avg_ms_24h, t)} note={`${t("mon_max")}: ${duration(m.records.max_ms_24h, t)}`} />
                  <Tile label={t("mon_retried")} value={m.jobs.retried} note={`${t("mon_attempts_max")}: ${m.jobs.attempts_max}`} />
                  <Link to="/admin/content-marking/failures" search={{ view: "origin" }}><Tile label={t("mon_origin")} value={m.origin_pending} tone={m.origin_pending > 0 ? "warn" : undefined} /></Link>
                </div>
              </section>
              <section className={card}>
                <h2 className={heading}>{t("mon_status")}</h2>
                <p className={`${hint} mt-1`}>{t("mon_status_hint")}</p>
                <Fields>
                  <F label={t("sec_worker")}><StateBadge state={worker} t={t} /></F>
                  <F label={t("sec_scheduler")}><StateBadge state={m.settings.scheduling_enabled ? "unverified" : off} t={t} /></F>
                  <F label={t("sec_processing")}><StateBadge state={m.settings.processing_enabled ? "unverified" : off} t={t} /></F>
                  <F label={t("sec_enforcement")}><StateBadge state={m.settings.enforced ? "unverified" : off} t={t} /></F>
                  <F label={t("mon_last_taken")}>{fmt(m.jobs.last_taken, lang) ?? t("never")}</F>
                  <F label={t("mon_last_processed")}>{fmt(m.records.last_processed, lang) ?? t("never")}</F>
                  <F label={t("mon_recording_since")}>{fmt(m.settings.recording_since, lang)}</F>
                  <F label={t("mon_scheduling_since")}>{fmt(m.settings.scheduling_since, lang) ?? t("never")}</F>
                </Fields>
              </section>
            </div>
          );
        }}
      </Loaded>
    </Shell>
  );
}
