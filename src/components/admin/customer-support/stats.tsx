// Customer Support administration, stage 8: General Statistics, Real-Time Monitoring,
// Operator Performance, Customer Satisfaction, Administrative Alerts and Action History.
// Separate pages; every figure is computed in the database for the chosen period, and a
// figure nobody recorded is shown as "no data", never as zero or an example.
import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Star } from "lucide-react";
import { Badge, F, Fields, Tile, card, chip, field, fmt, hint, link, tiles } from "@/components/admin/greeting-calendar/shared";
import { useI18n } from "@/lib/i18n";
import type { Lang } from "@/lib/i18n/types";
import type { SupFilter } from "@/lib/support/admin-model";
import { useSupportDesk } from "@/lib/support/desk";
import {
  loadSupportActionsFn, loadSupportAlertsFn, loadSupportMonitorFn, loadSupportOperatorPerfFn, loadSupportPerformanceFn,
  loadSupportSatisfactionFn, loadSupportStatsFn,
} from "@/lib/support/stats.functions";
import {
  ACTION_SOURCES, STAT_RANGES, durationText, statWindow,
  type ActionRow, type ActionSource, type Feedback, type NowCounts, type OperatorPerf, type Satisfaction, type StatPatch, type StatRange,
  type StatSearch, type SupAlert,
} from "@/lib/support/stats-model";
import { sectionName } from "./i18n";
import { Back, Frame, Loaded, SUP_QUERY, useSup, useSupQuery, type Tr } from "./pages";

export type StatPageProps = { search: StatSearch; setSearch: (patch: StatPatch) => void };

const rangeOf = (search: StatSearch): StatRange => statWindow(search).range;
const periodOf = (search: StatSearch) => ({ range: rangeOf(search), ...(search.from ? { from: search.from } : {}), ...(search.to ? { to: search.to } : {}) });
const periodKey = (search: StatSearch) => [rangeOf(search), search.from ?? "", search.to ?? ""] as const;
/** A label that exists, or the plain code when nobody translated it yet. */
const named = (t: Tr, key: string, fallback: string) => (t(key) === key ? fallback : t(key));

/** Today, week, month, year or two dates. Periods are counted in UTC. */
function RangeBar({ t, search, setSearch }: StatPageProps & { t: Tr }) {
  const range = search.range === "custom" ? "custom" : rangeOf(search);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {STAT_RANGES.map((value) => (
          <button key={value} type="button" aria-pressed={range === value} className={chip(range === value)}
            onClick={() => setSearch({ range: value === "today" ? undefined : value, page: undefined, ...(value === "custom" ? {} : { from: undefined, to: undefined }) })}>
            {t(`st_range_${value}`)}
          </button>
        ))}
      </div>
      <div className={range === "custom" ? "flex flex-wrap items-center gap-2" : "hidden"}>
        <input type="date" aria-label={t("st_from")} className={field} value={search.from ?? ""} onChange={(event) => setSearch({ from: event.target.value || undefined, page: undefined })} />
        <span className={hint}>—</span>
        <input type="date" aria-label={t("st_to")} className={field} value={search.to ?? ""} onChange={(event) => setSearch({ to: event.target.value || undefined, page: undefined })} />
        <span className={search.from && search.to ? "hidden" : hint}>{t("st_custom_hint")}</span>
      </div>
      <p className={hint}>{t("st_utc")}</p>
    </div>
  );
}

/** A counter that opens the list of the requests it counts. */
function RequestsTile({ filter, label, value, tone }: { filter: SupFilter; label: string; value: number; tone?: "bad" | "warn" }) {
  return (
    <Link to="/admin/customer-support/requests" search={{ filter }} className="block rounded-2xl transition hover:ring-2 hover:ring-primary/40">
      <Tile label={label} value={value} {...(tone && value > 0 ? { tone } : {})} />
    </Link>
  );
}

function NowTiles({ now, t, done }: { now: NowCounts; t: Tr; done?: number }) {
  return (
    <div className={tiles}>
      <RequestsTile filter="new" label={t("st_new")} value={now.fresh} tone="warn" />
      <RequestsTile filter="active" label={t("ov_active")} value={now.active} />
      <RequestsTile filter="processing" label={t("st_processing")} value={now.processing} />
      <RequestsTile filter="waiting" label={t("st_waiting")} value={now.waiting} />
      <RequestsTile filter="unanswered" label={t("st_unanswered")} value={now.unanswered} tone="warn" />
      <RequestsTile filter="overdue" label={t("st_overdue")} value={now.overdue} tone="bad" />
      <RequestsTile filter="unassigned" label={t("st_unassigned")} value={now.unassigned} />
      {done !== undefined && <RequestsTile filter="done" label={t("st_done")} value={done} />}
    </div>
  );
}

const Heading = ({ children }: { children: ReactNode }) => <h2 className="text-sm font-semibold text-foreground">{children}</h2>;
const money = (value: number | null, currency: string | null): string | null => (value === null ? null : `${value.toFixed(2)}${currency ? ` ${currency}` : ""}`);

function PrevNext({ t, page, hasMore, onPage }: { t: Tr; page: number; hasMore: boolean; onPage: (page: number) => void }) {
  const button = "rounded-md border border-border/60 bg-background px-3 py-1.5 text-xs text-foreground disabled:opacity-40";
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
      <span>{t("page")} {page}</span>
      <span className="flex gap-2">
        <button type="button" className={button} disabled={page <= 1} onClick={() => onPage(page - 1)}>{t("prev")}</button>
        <button type="button" className={button} disabled={!hasMore} onClick={() => onPage(page + 1)}>{t("next")}</button>
      </span>
    </div>
  );
}

// ---- General Statistics ----

export function SupportStatsPage({ search, setSearch }: StatPageProps) {
  const { t, lang } = useSup();
  const load = useServerFn(loadSupportStatsFn);
  const q = useSupQuery(["stats", ...periodKey(search)], () => load({ data: periodOf(search) }));
  const number = (value: number) => value.toLocaleString(lang);
  const none = t("st_no_data");
  return (
    <Frame title={t("nav_stats")} intro={t("st_intro")} back={<Back to="home" t={t} />}>
      <Loaded q={q} t={t}>
        {(s) => (
          <>
            <section className="space-y-2">
              <Heading>{t("st_now")}</Heading>
              <NowTiles now={s.now} t={t} done={s.doneNow} />
              <div className={tiles}>
                <RequestsTile filter="all" label={t("st_total")} value={s.total} />
                <Link to="/admin/customer-support/monitoring" className="block rounded-2xl transition hover:ring-2 hover:ring-primary/40">
                  <Tile label={t("st_operators_available")} value={`${number(s.operators.available)} / ${number(s.operators.active)}`} note={t("st_operators_note")} />
                </Link>
              </div>
            </section>

            <section className="space-y-2">
              <Heading>{t("st_period")}</Heading>
              <RangeBar t={t} search={search} setSearch={setSearch} />
              <div className={tiles}>
                <Tile label={t("st_created")} value={number(s.created)} />
                <Tile label={t("st_completed")} value={number(s.completed)} />
                <Tile label={t("st_first_response")} value={durationText(s.firstResponse.seconds) ?? none} note={`${t("requests")}: ${number(s.firstResponse.n)}`} />
                <Tile label={t("st_resolution")} value={durationText(s.resolution.seconds) ?? none} note={`${t("requests")}: ${number(s.resolution.n)}`} />
                <Tile label={t("st_reopened")} value={number(s.reopened)} />
                <RequestsTile filter="ai_resolved" label={t("st_ai_resolved")} value={s.aiResolved} />
                <RequestsTile filter="ai_escalated" label={t("st_ai_escalated")} value={s.aiEscalated} />
                <Link to="/admin/customer-support/satisfaction" search={search} className="block rounded-2xl transition hover:ring-2 hover:ring-primary/40">
                  <Tile label={t("st_rating")} value={s.ratings.avg === null ? none : s.ratings.avg.toFixed(2)} note={`${t("st_ratings")}: ${number(s.ratings.n)}`} />
                </Link>
              </div>
            </section>

            <section className="space-y-2">
              <Heading>{t("st_costs")}</Heading>
              <div className={tiles}>
                <Tile label={t("st_ai_paid")} value={number(s.ai.paid)} />
                <Tile label={t("st_ai_cost")} value={money(s.ai.cost, s.ai.currency) ?? none}
                  note={s.ai.cost === null ? t("st_cost_none") : `${t("st_cost_reported")}: ${money(s.ai.reported ?? 0, s.ai.currency)} · ${t("st_cost_estimated")}: ${money(s.ai.cost - (s.ai.reported ?? 0), s.ai.currency)}`} />
                <Tile label={t("st_ai_failures")} value={number(s.ai.failures)} {...(s.ai.failures > 0 ? { tone: "warn" as const } : {})} />
                <Tile label={t("st_tr_chars")} value={number(s.translation.chars)} note={`${t("st_tr_requests")}: ${number(s.translation.requests)}`} />
                <Tile label={t("st_tr_cost")} value={s.translation.cost === null ? none : `≈ ${money(s.translation.cost, s.translation.currency)}`} note={t(s.translation.cost === null ? "st_cost_none" : "st_cost_estimated")} />
                <Tile label={t("st_tr_failures")} value={number(s.translation.failures)} {...(s.translation.failures > 0 ? { tone: "warn" as const } : {})} />
              </div>
              <p className={hint}>{t("st_costs_hint")}</p>
            </section>

            <section className={card}>
              <Heading>{t("st_by_operator")}</Heading>
              <p className={s.byOperator.length ? "hidden" : `${hint} mt-2`}>{t("empty")}</p>
              <ul className="mt-2 divide-y divide-border/60">
                {s.byOperator.map((o) => (
                  <li key={o.userId} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-1.5 text-sm">
                    <Link to="/admin/customer-support/performance/$userId" params={{ userId: o.userId }} search={search} className={`min-w-0 truncate ${link}`}>{o.name}</Link>
                    <span className="tabular-nums text-foreground">{number(o.assigned)}</span>
                  </li>
                ))}
              </ul>
            </section>

            <section className={card}>
              <Heading>{t("st_assist")}</Heading>
              <p className={Object.keys(s.assist).length ? "hidden" : `${hint} mt-2`}>{t("st_assist_none")}</p>
              <Fields>
                {Object.entries(s.assist).map(([status, count]) => <F key={status} label={named(t, `as_s_${status}`, status)}>{number(count)}</F>)}
              </Fields>
              <Link to="/admin/customer-support/assistance" className={`mt-2 inline-block text-sm ${link}`}>{t("nav_assist")}</Link>
            </section>
          </>
        )}
      </Loaded>
    </Frame>
  );
}

// ---- Real-Time Monitoring ----

export function SupportMonitorPage() {
  const { t, lang } = useSup();
  const load = useServerFn(loadSupportMonitorFn);
  // Refreshed every 30 seconds, only while this page is open and its tab is visible.
  const q = useQuery({
    queryKey: [SUP_QUERY, "monitor"], queryFn: () => load(), staleTime: 10_000, retry: false,
    refetchInterval: 30_000, refetchIntervalInBackground: false,
  });
  const state = (on: boolean, paused: string | null) => (
    <Badge tone={!on ? "muted" : paused ? "bad" : "good"}>{t(!on ? "st_svc_off" : paused ? "st_svc_paused" : "st_svc_on")}</Badge>
  );
  return (
    <Frame title={t("nav_monitor")} intro={t("mon_intro")} back={<Back to="home" t={t} />}
      actions={<span className={hint}>{q.data?.ok ? `${t("mon_updated")}: ${fmt(q.data.data.at, lang) ?? ""}` : ""}</span>}>
      <Loaded q={q} t={t}>
        {(m) => (
          <>
            <NowTiles now={m.now} t={t} />
            <p className={hint}>{t("mon_overdue_rule").replace("{n}", String(m.overdueMinutes))}</p>

            <section className={card}>
              <Heading>{t("mon_operators")}</Heading>
              <p className={m.operators.length ? "hidden" : `${hint} mt-2`}>{t("empty")}</p>
              <ul className="mt-2 divide-y divide-border/60">
                {m.operators.map((o) => (
                  <li key={o.userId} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-2 text-sm">
                    <span className="min-w-0">
                      <Link to="/admin/customer-support/performance/$userId" params={{ userId: o.userId }} className={`block truncate ${link}`}>{o.name}</Link>
                      <span className={`${hint} block truncate`}>{o.jobTitle ?? ""}</span>
                    </span>
                    <span className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                      <Badge tone={o.connected && o.availability === "online" ? "good" : o.connected ? "warn" : "muted"}>
                        {o.connected ? t(`av_${o.availability}`) : t("av_disconnected")}
                      </Badge>
                      <Badge tone={o.load >= o.limit ? "warn" : "muted"}>{o.load} / {o.limit}</Badge>
                      {o.unanswered > 0 && <Badge tone="bad">{o.unanswered} {t("st_unanswered")}</Badge>}
                    </span>
                  </li>
                ))}
              </ul>
            </section>

            <section className={card}>
              <Heading>{t("mon_waiting")}</Heading>
              <p className={m.waiting.length ? "hidden" : `${hint} mt-2`}>{t("mon_waiting_none")}</p>
              <ul className="mt-2 divide-y divide-border/60">
                {m.waiting.map((w) => (
                  <li key={w.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-2 text-sm">
                    <span className="min-w-0">
                      <Link to="/admin/customer-support/requests/$requestId" params={{ requestId: w.id }} className={`font-medium ${link}`}>{w.reference}</Link>
                      <span className={`${hint} ml-2`}>{sectionName(lang, w.section) ?? ""}</span>
                      <span className={`${hint} block truncate`}>{w.assigneeName ?? t("unassigned")}</span>
                    </span>
                    <span className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                      {w.priority !== "normal" && <Badge tone={w.priority === "low" ? "muted" : "warn"}>{t(`pr_${w.priority}`)}</Badge>}
                      <span className={hint}>{t("mon_since")} {fmt(w.since, lang)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>

            <section className={card}>
              <Heading>{t("mon_services")}</Heading>
              <Fields>
                <F label={t("nav_ai")}>{state(m.ai.on, m.ai.pausedUntil)}</F>
                <F label={t("mon_ai_running")}>{m.ai.running}</F>
                <F label={t("mon_ai_error")}>{m.ai.lastErrorAt ? `${fmt(m.ai.lastErrorAt, lang)} · ${m.ai.lastErrorCode ?? ""}` : t("none")}</F>
                <F label={t("nav_translation")}>{state(m.translation.on, m.translation.pausedUntil)}</F>
                <F label={t("mon_tr_pending")}>{m.translation.pending}</F>
                <F label={t("mon_tr_error")}>{m.translation.lastErrorAt ? `${fmt(m.translation.lastErrorAt, lang)} · ${m.translation.lastErrorCode ?? ""}` : t("none")}</F>
                <F label={t("mon_assist_active")}>{m.assist.active}</F>
                <F label={t("mon_assist_pending")}>{m.assist.pending}</F>
              </Fields>
            </section>
          </>
        )}
      </Loaded>
    </Frame>
  );
}

// ---- Operator Performance ----

function Stars({ value }: { value: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${value} / 5`}>
      {[1, 2, 3, 4, 5].map((n) => <Star key={n} className={n <= value ? "h-3.5 w-3.5 fill-primary text-primary" : "h-3.5 w-3.5 text-muted-foreground"} aria-hidden="true" />)}
    </span>
  );
}

function PerfFields({ o, t, lang }: { o: OperatorPerf; t: Tr; lang: Lang }) {
  const none = t("st_no_data");
  const number = (value: number) => value.toLocaleString(lang);
  return (
    <Fields>
      <F label={t("pf_assigned")}>{number(o.assigned)}</F>
      <F label={t("pf_completed")}>{number(o.completed)}</F>
      <F label={t("pf_transferred")}>{number(o.transferred)}</F>
      <F label={t("st_first_response")}>{durationText(o.firstSeconds) ?? none}</F>
      <F label={t("st_resolution")}>{durationText(o.resolutionSeconds) ?? none}</F>
      <F label={t("pf_unanswered")}>{number(o.unanswered)}</F>
      <F label={t("pf_active_now")}>{number(o.activeNow)}</F>
      <F label={t("st_reopened")}>{number(o.reopened)}</F>
      <F label={t("st_rating")}>{o.ratingAvg === null ? none : `${o.ratingAvg.toFixed(2)} (${number(o.ratings)})`}</F>
      <F label={t("pf_assist")}>{`${number(o.assistHeld)} / ${number(o.assistRequested)}`}</F>
    </Fields>
  );
}

export function SupportPerformancePage({ search, setSearch }: StatPageProps) {
  const { t, lang } = useSup();
  const load = useServerFn(loadSupportPerformanceFn);
  const q = useSupQuery(["performance", ...periodKey(search)], () => load({ data: periodOf(search) }));
  return (
    <Frame title={t("nav_performance")} intro={t("pf_intro")} back={<Back to="home" t={t} />}>
      <RangeBar t={t} search={search} setSearch={setSearch} />
      <Loaded q={q} t={t}>
        {(p) => (p.operators.length === 0 ? <p className={`${card} ${hint}`}>{t("empty")}</p> : (
          <ul className="space-y-3">
            {p.operators.map((o) => (
              <li key={o.userId} className={card}>
                <div className="flex flex-wrap items-center gap-2">
                  <Link to="/admin/customer-support/performance/$userId" params={{ userId: o.userId }} search={search} className={`text-sm font-medium ${link}`}>{o.name}</Link>
                  <span className={hint}>{o.jobTitle ?? ""}</span>
                  {!o.active && <Badge tone="muted">{t("pf_inactive")}</Badge>}
                </div>
                <PerfFields o={o} t={t} lang={lang} />
              </li>
            ))}
          </ul>
        ))}
      </Loaded>
      <p className={hint}>{t("pf_note")}</p>
    </Frame>
  );
}

function FeedbackList({ rows, t, lang, showOperator }: { rows: Feedback[]; t: Tr; lang: Lang; showOperator: boolean }) {
  if (rows.length === 0) return <p className={`${card} ${hint}`}>{t("sat_none")}</p>;
  return (
    <ul className="space-y-2">
      {rows.map((f) => (
        <li key={f.id} className="rounded-lg border border-border/60 bg-background/60 px-3 py-2 text-sm">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Stars value={f.rating} />
            <Link to="/admin/customer-support/requests/$requestId" params={{ requestId: f.requestId }} className={`font-medium ${link}`}>{f.reference}</Link>
            <span className={hint}>{fmt(f.at, lang)}</span>
            {f.aiOnly && <Badge tone="muted">{t("sat_ai_only")}</Badge>}
            {f.earlier > 0 && <Badge tone="muted">{t("sat_changed").replace("{n}", String(f.earlier))}</Badge>}
            {showOperator && f.operatorId && (
              <Link to="/admin/customer-support/performance/$userId" params={{ userId: f.operatorId }} className={`text-xs ${link}`}>{f.operatorName ?? t("actor_operator")}</Link>
            )}
          </div>
          <p className={f.comment ? "mt-1 whitespace-pre-wrap break-words text-foreground" : "hidden"}>{f.comment ?? ""}</p>
        </li>
      ))}
    </ul>
  );
}

export function SupportOperatorPerfPage({ userId, search, setSearch }: StatPageProps & { userId: string }) {
  const { t, lang } = useSup();
  const load = useServerFn(loadSupportOperatorPerfFn);
  const page = search.page ?? 1;
  const q = useSupQuery(["performance", userId, ...periodKey(search), page], () => load({ data: { ...periodOf(search), userId, page } }));
  return (
    <Frame title={q.data?.ok && q.data.data.operator ? q.data.data.operator.name : t("nav_performance")} intro={t("pf_one_intro")}
      back={<Back to="performance" t={t} />}>
      <RangeBar t={t} search={search} setSearch={setSearch} />
      <Loaded q={q} t={t}>
        {(p) => (p.operator === null ? <p className={`${card} ${hint}`}>{t("empty")}</p> : (
          <>
            <section className={card}>
              <div className="flex flex-wrap items-center gap-2">
                <Heading>{p.operator.employeeName}</Heading>
                <span className={hint}>{p.operator.jobTitle ?? ""}</span>
                {!p.operator.active && <Badge tone="muted">{t("pf_inactive")}</Badge>}
              </div>
              <PerfFields o={p.operator} t={t} lang={lang} />
            </section>
            <section className="space-y-2">
              <Heading>{t("sat_feedback")}</Heading>
              <FeedbackList rows={p.feedback.rows} t={t} lang={lang} showOperator={false} />
              <PrevNext t={t} page={p.feedback.page} hasMore={p.feedback.hasMore} onPage={(next) => setSearch({ page: next > 1 ? next : undefined })} />
            </section>
            <p className={hint}>{t("pf_note")}</p>
          </>
        ))}
      </Loaded>
    </Frame>
  );
}

// ---- Customer Satisfaction ----

function Distribution({ s, t, lang }: { s: Satisfaction; t: Tr; lang: Lang }) {
  return (
    <ul className="mt-2 space-y-1">
      {[5, 4, 3, 2, 1].map((rating) => {
        const count = s.dist[String(rating)] ?? 0;
        const share = s.n > 0 ? Math.round((count / s.n) * 100) : 0;
        return (
          <li key={rating} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 text-sm">
            <Stars value={rating} />
            <span className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true"><span className="block h-full bg-primary" style={{ width: `${share}%` }} /></span>
            <span className="tabular-nums text-foreground">{count.toLocaleString(lang)}</span>
          </li>
        );
      })}
      <li className={s.n > 0 ? "hidden" : hint}>{t("sat_none")}</li>
    </ul>
  );
}

export function SupportSatisfactionPage({ search, setSearch }: StatPageProps) {
  const { t, lang } = useSup();
  const load = useServerFn(loadSupportSatisfactionFn);
  const page = search.page ?? 1;
  const q = useSupQuery(["satisfaction", ...periodKey(search), page], () => load({ data: { ...periodOf(search), page } }));
  const number = (value: number) => value.toLocaleString(lang);
  return (
    <Frame title={t("nav_satisfaction")} intro={t("sat_intro")} back={<Back to="home" t={t} />}>
      <RangeBar t={t} search={search} setSearch={setSearch} />
      <Loaded q={q} t={t}>
        {(s) => (
          <>
            <div className={tiles}>
              <Tile label={t("st_rating")} value={s.avg === null ? t("st_no_data") : s.avg.toFixed(2)} note={t("sat_scale")} />
              <Tile label={t("st_ratings")} value={number(s.n)} />
              <Tile label={t("st_completed")} value={number(s.completed)} />
              <Tile label={t("sat_unrated")} value={number(s.unrated)} note={t("sat_unrated_note")} />
            </div>
            <section className={card}>
              <Heading>{t("sat_dist")}</Heading>
              <Distribution s={s} t={t} lang={lang} />
            </section>
            <section className="space-y-2">
              <Heading>{t("sat_feedback")}</Heading>
              <FeedbackList rows={s.rows} t={t} lang={lang} showOperator />
              <PrevNext t={t} page={s.page} hasMore={s.hasMore} onPage={(next) => setSearch({ page: next > 1 ? next : undefined })} />
            </section>
            <p className={hint}>{t("sat_note")}</p>
          </>
        )}
      </Loaded>
    </Frame>
  );
}

// ---- Administrative Alerts ----

function AlertCard({ a, t, lang, currency }: { a: SupAlert; t: Tr; lang: Lang; currency: string | null }) {
  const amount = (value: number, unit: string) => (unit === "money" ? `${value.toFixed(2)}${currency ? ` ${currency}` : ""}` : value.toLocaleString(lang));
  return (
    <li className={card}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={a.level === "bad" ? "bad" : "warn"}>{t(a.level === "bad" ? "al_level_bad" : "al_level_warn")}</Badge>
        <h2 className="text-sm font-semibold text-foreground">{t(`al_${a.kind}`)}</h2>
        {a.count !== null && <span className="ml-auto text-sm tabular-nums text-foreground">{a.count.toLocaleString(lang)}</span>}
      </div>
      <p className={`${hint} mt-1`}>{t(`al_${a.kind}_text`).replace("{n}", String(a.threshold ?? ""))}</p>
      <ul className={a.requests.length ? "mt-2 space-y-1 text-sm" : "hidden"}>
        {a.requests.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-2">
            <Link to="/admin/customer-support/requests/$requestId" params={{ requestId: r.id }} className={`font-medium ${link}`}>{r.reference}</Link>
            <span className={hint}>{t("mon_since")} {fmt(r.since, lang)} · {r.assigneeName ?? t("unassigned")}</span>
          </li>
        ))}
      </ul>
      <ul className={a.operators.length ? "mt-2 space-y-1 text-sm" : "hidden"}>
        {a.operators.map((o) => (
          <li key={o.userId} className="flex flex-wrap items-center gap-x-2">
            <Link to="/admin/customer-support/performance/$userId" params={{ userId: o.userId }} className={link}>{o.name}</Link>
            <span className={hint}>{o.load} / {o.limit}</span>
          </li>
        ))}
      </ul>
      <ul className={a.limits.length ? "mt-2 space-y-1 text-sm" : "hidden"}>
        {a.limits.map((l) => (
          <li key={`${l.service}-${l.period}-${l.unit}`} className="flex flex-wrap items-center gap-x-2">
            <span className="text-foreground">{t(l.service === "ai" ? "al_svc_ai" : "al_svc_translation")} · {t(`al_period_${l.period}`)} · {t(`al_unit_${l.unit}`)}</span>
            <span className={hint}>{amount(l.used, l.unit)} {t("of")} {amount(l.limit, l.unit)}</span>
          </li>
        ))}
      </ul>
      <p className={a.code || a.at ? `${hint} mt-2` : "hidden"}>
        {a.at ? fmt(a.at, lang) : ""}{a.code ? ` · ${a.code}` : ""}{a.pausedUntil ? ` · ${t("al_paused_until")} ${fmt(a.pausedUntil, lang)}` : ""}
      </p>
      <p className={a.detail ? `${hint} mt-2` : "hidden"}>
        {a.detail ? `${t("al_d_runs")}: ${a.detail.cleanupRuns} · ${t("al_d_files")}: ${a.detail.cleanupFiles} · ${t("al_d_ai")}: ${a.detail.aiExpired}` : ""}
      </p>
      <div className="mt-2 flex flex-wrap gap-3 text-sm">
        {(a.kind === "overdue" || a.kind === "unanswered" || a.kind === "no_operators" || a.kind === "workload") && (
          <Link to="/admin/customer-support/requests" search={{ filter: a.kind === "overdue" ? "overdue" : "unanswered" }} className={link}>{t("al_open_requests")}</Link>
        )}
        {(a.kind === "no_operators" || a.kind === "workload") && <Link to="/admin/customer-support/monitoring" className={link}>{t("nav_monitor")}</Link>}
        {(a.kind === "ai_failure" || a.kind === "no_price" || a.limits.some((l) => l.service === "ai")) && <Link to="/admin/customer-support/ai" className={link}>{t("nav_ai")}</Link>}
        {(a.kind === "translation_failure" || a.limits.some((l) => l.service === "translation")) && <Link to="/admin/customer-support/translation" className={link}>{t("nav_translation")}</Link>}
        {a.kind === "errors" && <Link to="/admin/customer-support/settings" className={link}>{t("nav_settings")}</Link>}
      </div>
    </li>
  );
}

export function SupportAlertsPage() {
  const { t, lang } = useSup();
  const desk = useSupportDesk(true).data;
  const load = useServerFn(loadSupportAlertsFn);
  const q = useSupQuery(["alerts"], () => load());
  return (
    <Frame title={t("nav_alerts")} intro={t("al_intro")} back={<Back to="home" t={t} />}>
      <Loaded q={q} t={t}>
        {(p) => (
          <>
            {p.alerts.length === 0 ? <p className={`${card} ${hint}`}>{t("al_none")}</p> : (
              <ul className="space-y-3">{p.alerts.map((a) => <AlertCard key={a.kind} a={a} t={t} lang={lang} currency={p.currency} />)}</ul>
            )}
            <p className={hint}>
              {t("al_email_off")}{" "}
              {desk?.admin && <Link to="/admin/customer-support/settings" className={link}>{t("nav_settings")}</Link>}
            </p>
          </>
        )}
      </Loaded>
    </Frame>
  );
}

// ---- Action History ----

function ActionLine({ a, t, lang }: { a: ActionRow; t: Tr; lang: Lang }) {
  const { t: site } = useI18n();
  let what: string;
  if (a.source === "status") {
    const [from, to] = a.action.split(">");
    what = `${from ? site(`support_status_${from}`) : t("hist_created")} → ${site(`support_status_${to ?? ""}`)}`;
  } else if (a.source === "assignment") {
    what = `${named(t, `k_${a.action}`, a.action)}${a.fromName || a.toName ? `: ${a.fromName ?? "—"} → ${a.toName ?? "—"}` : ""}`;
  } else if (a.source === "operator") {
    what = `${named(t, `ev_${a.action}`, a.action)}${a.operatorName ? `: ${a.operatorName}` : ""}`;
  } else if (a.source === "settings") {
    what = named(t, `act_${a.action.replace("support.", "")}`, a.action);
  } else {
    what = named(t, `as_ev_${a.action}`, a.action);
  }
  const actor = t(a.actorType === "customer" ? "actor_customer" : a.actorType === "assistant" ? "actor_assistant" : a.actorType === "system" ? "actor_system" : "actor_operator");
  return (
    <li className="rounded-lg border border-border/60 bg-background/60 px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Badge tone="muted">{t(`act_src_${a.source}`)}</Badge>
        <span className="text-foreground">{what}</span>
        {a.requestId && a.reference && (
          <Link to="/admin/customer-support/requests/$requestId" params={{ requestId: a.requestId }} className={`font-medium ${link}`}>{a.reference}</Link>
        )}
        {a.sessionId && <Link to="/admin/customer-support/assistance/$sessionId" params={{ sessionId: a.sessionId }} className={`text-xs ${link}`}>{t("nav_assist")}</Link>}
        <span className={hint}>{fmt(a.at, lang)}</span>
      </div>
      <p className={`${hint} mt-0.5`}>{actor}{a.actorName ? ` · ${a.actorName}` : ""}{a.actorId && !a.actorName && a.actorType !== "customer" ? <> · <code className="break-all text-[11px]">{a.actorId}</code></> : null}</p>
    </li>
  );
}

export function SupportActionsPage({ search, setSearch }: StatPageProps) {
  const { t, lang } = useSup();
  const load = useServerFn(loadSupportActionsFn);
  const source: ActionSource = (ACTION_SOURCES as readonly string[]).includes(search.src ?? "") ? (search.src as ActionSource) : "all";
  const page = search.page ?? 1;
  const q = useSupQuery(["actions", source, page], () => load({ data: { source, page } }));
  return (
    <Frame title={t("nav_actions")} intro={t("act_intro")} back={<Back to="home" t={t} />}>
      <div className="flex flex-wrap items-center gap-1.5">
        {ACTION_SOURCES.map((value) => (
          <button key={value} type="button" aria-pressed={source === value} className={chip(source === value)} onClick={() => setSearch({ src: value === "all" ? undefined : value, page: undefined })}>
            {t(`act_src_${value}`)}
          </button>
        ))}
      </div>
      <Loaded q={q} t={t}>
        {(p) => (
          <>
            {p.rows.length === 0 ? <p className={`${card} ${hint}`}>{t("empty")}</p> : (
              <ul className="space-y-2">{p.rows.map((a) => <ActionLine key={a.id} a={a} t={t} lang={lang} />)}</ul>
            )}
            <PrevNext t={t} page={p.page} hasMore={p.hasMore} onPage={(next) => setSearch({ page: next > 1 ? next : undefined })} />
          </>
        )}
      </Loaded>
      <p className={hint}>{t("act_note")}</p>
    </Frame>
  );
}
