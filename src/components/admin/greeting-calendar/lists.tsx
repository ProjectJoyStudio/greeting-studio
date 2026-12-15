// Greeting Calendar administration: Customer Calendars (with one customer's
// page and the history of one event or one occurrence), Technical Failures,
// Events Without Acknowledgement and Notification History. Read-only.
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import type { Lang } from "@/lib/i18n/types";
import {
  CAL_NOTIFICATION_FILTER_KEYS, CAL_OCCURRENCE_STATUSES, CAL_TROUBLE, CAL_UUID, calText, pickOne,
  type CalEventRow, type CalScheduleChange, type CalSearch,
} from "@/lib/greeting-calendar/admin-model";
import {
  listCalendarCustomersFn, listCalendarEventsFn, listCalendarIncidentsFn, loadCalendarCustomerFn, loadCalendarEventFn,
  loadCalendarOccurrenceFn, loadCalendarStatsFn,
} from "@/lib/greeting-calendar/admin.functions";
import {
  BackLink, Badge, F, Fields, Id, Loaded, NotificationCard, NotificationList, OccurrenceCard, OccurrenceList, Pager, RangeBar, Shell, Tile,
  card, chip, coded, field, fmt, hint, link, tiles, useBounds, useCal, useCalQuery, type PageProps, type Tr,
} from "./shared";

const heading = "text-sm font-semibold text-foreground";
const pageOf = (search: CalSearch) => search.page ?? 1;

function UserSearch({ t, initial, onFound }: { t: Tr; initial?: string | undefined; onFound: (userId: string) => void }) {
  const [value, setValue] = useState(initial ?? "");
  const [bad, setBad] = useState(false);
  function submit(e: FormEvent) {
    e.preventDefault();
    const id = value.trim().toLowerCase();
    if (!CAL_UUID.test(id)) { setBad(true); return; }
    setBad(false);
    onFound(id);
  }
  return (
    <form onSubmit={submit} className={card}>
      <label htmlFor="gcal-user" className="text-xs font-medium text-foreground">{t("search_user")}</label>
      <div className="mt-1 grid grid-cols-[minmax(0,1fr)_auto] gap-2">
        <input id="gcal-user" className={`${field} min-w-0 font-mono`} value={value} placeholder="00000000-0000-0000-0000-000000000000"
          aria-invalid={bad} onChange={(e) => setValue(e.target.value)} />
        <button type="submit" className="shrink-0 rounded-md bg-primary px-3 py-2 text-xs font-medium text-primary-foreground">{t("open")}</button>
      </div>
      {bad && <p role="alert" className="mt-1 text-xs text-destructive">{t("search_user_bad")}</p>}
    </form>
  );
}

function EventCard({ e, t, lang }: { e: CalEventRow; t: Tr; lang: Lang }) {
  return (
    <li className={card}>
      <div className="flex flex-wrap items-center gap-2">
        <Link to="/admin/greeting-calendar/events/$eventId" params={{ eventId: e.id }} className={`min-w-0 text-sm font-medium ${link}`}>
          {calText(e)}
        </Link>
        {e.repeats_annually && <Badge tone="muted">{t("annual")}</Badge>}
        {e.current_occurrence_id && <Badge tone="good">{t("occ_active")}</Badge>}
      </div>
      <Fields>
        <F label={t("user_id")}>
          <Link to="/admin/greeting-calendar/customers/$userId" params={{ userId: e.user_id }} className={link}><Id value={e.user_id} /></Link>
        </F>
        <F label={t("scheduled_date")}>{e.reminder_date} · {e.reminder_time.slice(0, 5)}</F>
        <F label={t("next_reminder")}>{fmt(e.next_reminder_at, lang) ?? t("none")}</F>
        <F label={t("created_at")}>{fmt(e.created_at, lang)}</F>
        <F label={t("event_id")}><Id value={e.id} /></F>
      </Fields>
    </li>
  );
}

export function CalendarCustomersPage({ search, setSearch }: PageProps) {
  const { t, lang } = useCal();
  const navigate = useNavigate();
  const view = pickOne(search.view, ["customers", "events", "occurrences"] as const) ?? "customers";
  const page = pageOf(search);
  const onPage = (next: number) => setSearch({ page: next > 1 ? next : undefined });
  const bounds = useBounds(search, "all");
  const upcoming = search.status === "upcoming";
  const customers = useServerFn(listCalendarCustomersFn);
  const events = useServerFn(listCalendarEventsFn);
  const customersQ = useCalQuery(["customers", page], () => customers({ data: { page } }), { enabled: view === "customers" });
  const eventsQ = useCalQuery(["events", upcoming, page], () => events({ data: { upcoming, user: null, page } }), { enabled: view === "events" });
  return (
    <Shell t={t} title={t("nav_customers")} intro={t("customers_intro")}>
      <UserSearch t={t} onFound={(userId) => void navigate({ to: "/admin/greeting-calendar/customers/$userId", params: { userId } })} />
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("view")}>
        {(["customers", "events", "occurrences"] as const).map((v) => (
          <button key={v} type="button" aria-pressed={view === v} className={chip(view === v)}
            onClick={() => setSearch({ view: v, status: undefined, page: undefined })}>{t(`view_${v}`)}</button>
        ))}
      </div>
      {view === "customers" && (
        <Loaded q={customersQ} t={t}>
          {(data) => (
            <div className="space-y-3">
              {data.rows.length === 0 ? <p className={`${card} ${hint}`}>{t("empty")}</p> : (
                <ul className="space-y-2">
                  {data.rows.map((c) => (
                    <li key={c.user_id} className={`${card} grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto_auto] sm:items-center`}>
                      <Link to="/admin/greeting-calendar/customers/$userId" params={{ userId: c.user_id }} className={`min-w-0 ${link}`}><Id value={c.user_id} /></Link>
                      <span><Badge tone={c.access === "paid" || c.access === "free" ? "good" : c.access === "expired" ? "bad" : "muted"}>{t(`cust_${c.access}`)}</Badge></span>
                      <span className="text-xs text-foreground">{c.timezone}</span>
                      <span className={hint}>{t("since")} {fmt(c.created_at, lang)}</span>
                    </li>
                  ))}
                </ul>
              )}
              <Pager t={t} page={data.page} pageSize={data.pageSize} total={data.total} onPage={onPage} />
            </div>
          )}
        </Loaded>
      )}
      {view === "events" && (
        <>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" aria-pressed={!upcoming} className={chip(!upcoming)} onClick={() => setSearch({ status: undefined, page: undefined })}>{t("events_all")}</button>
            <button type="button" aria-pressed={upcoming} className={chip(upcoming)} onClick={() => setSearch({ status: "upcoming", page: undefined })}>{t("events_upcoming")}</button>
          </div>
          <Loaded q={eventsQ} t={t}>
            {(data) => (
              <div className="space-y-3">
                {data.rows.length === 0 ? <p className={`${card} ${hint}`}>{t("empty")}</p>
                  : <ul className="space-y-3">{data.rows.map((e) => <EventCard key={e.id} e={e} t={t} lang={lang} />)}</ul>}
                <Pager t={t} page={data.page} pageSize={data.pageSize} total={data.total} onPage={onPage} />
              </div>
            )}
          </Loaded>
        </>
      )}
      {view === "occurrences" && (
        <>
          <RangeBar t={t} search={search} setSearch={setSearch} fallback="all" />
          <label className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {t("status")}
            <select className={field} value={pickOne(search.status, CAL_OCCURRENCE_STATUSES) ?? ""}
              onChange={(e) => setSearch({ status: e.target.value || undefined, page: undefined })}>
              <option value="">{t("any")}</option>
              {CAL_OCCURRENCE_STATUSES.map((s) => <option key={s} value={s}>{t(`occ_${s}`)}</option>)}
            </select>
          </label>
          <OccurrenceList t={t} lang={lang} page={page} onPage={onPage}
            filters={{ status: pickOne(search.status, CAL_OCCURRENCE_STATUSES), trouble: null, user: null, event: null, from: bounds.from, to: bounds.to }} />
        </>
      )}
    </Shell>
  );
}

export function CalendarCustomerPage({ userId, search, setSearch }: PageProps & { userId: string }) {
  const { t, lang } = useCal();
  const load = useServerFn(loadCalendarCustomerFn);
  const valid = CAL_UUID.test(userId);
  const q = useCalQuery(["customer", userId], () => load({ data: { userId } }), { enabled: valid });
  if (!valid) return <Shell t={t} title={t("customer_title")} back={<BackLink to="customers" t={t} />}><p role="alert" className={`${card} text-sm text-destructive`}>{t("search_user_bad")}</p></Shell>;
  return (
    <Shell t={t} title={t("customer_title")} back={<BackLink to="customers" t={t} />}>
      <Loaded q={q} t={t}>
        {(c) => (
          <div className="space-y-4">
            <section className={card}>
              <Fields>
                <F label={t("user_id")}><Id value={c.userId} /></F>
                <F label={t("timezone")}>{c.preferences ? `${c.preferences.timezone} (${t(`tz_${c.preferences.timezone_source}`)})` : t("no_calendar")}</F>
                <F label={t("since")}>{fmt(c.preferences?.created_at, lang) ?? t("na")}</F>
              </Fields>
            </section>
            <div className={tiles}>
              <Tile label={t("st_events")} value={c.events} />
              <Tile label={t("st_upcoming")} value={c.events_upcoming} />
              <Tile label={t("st_active")} value={c.occurrences.active} />
              <Tile label={t("st_acknowledged")} value={c.occurrences.acknowledged} />
              <Tile label={t("st_unacknowledged")} value={c.occurrences.unacknowledged} />
              <Tile label={t("st_affected")} value={c.occurrences.affected} tone={c.occurrences.affected > 0 ? "bad" : undefined} />
              <Tile label={t("st_submitted")} value={c.occurrences.submitted} />
            </div>
            <section className="space-y-2">
              <h2 className={heading}>{t("customer_events")}</h2>
              {c.eventRows.length === 0 ? <p className={`${card} ${hint}`}>{t("empty")}</p>
                : <ul className="space-y-3">{c.eventRows.map((e) => <EventCard key={e.id} e={e} t={t} lang={lang} />)}</ul>}
            </section>
            <section className="space-y-2">
              <h2 className={heading}>{t("customer_occurrences")}</h2>
              <p className={hint}>{t("history_kept")}</p>
              <OccurrenceList t={t} lang={lang} page={pageOf(search)} onPage={(next) => setSearch({ page: next > 1 ? next : undefined })}
                filters={{ status: null, trouble: null, user: c.userId, event: null, from: null, to: null }} />
            </section>
          </div>
        )}
      </Loaded>
    </Shell>
  );
}

/** Recorded schedule changes of one event, newest first. Read-only; kept after the event is deleted. */
function ScheduleChanges({ changes, t, lang }: { changes: CalScheduleChange[]; t: Tr; lang: Lang }) {
  const side = (date: string | null, time: string | null, annual: boolean | null, tz: string | null) =>
    date === null || time === null ? t("none") : `${date} · ${time.slice(0, 5)} · ${t(annual ? "annual" : "once")} · ${tz ?? t("na")}`;
  return (
    <section className="space-y-2">
      <h2 className={heading}>{t("sc_title")}</h2>
      <p className={hint}>{t("sc_note")}</p>
      {changes.length === 0 ? <p className={`${card} ${hint}`}>{t("sc_empty")}</p> : (
        <ul className="space-y-2">
          {changes.map((c) => (
            <li key={c.id} className={card}>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={c.change === "deleted" ? "bad" : "muted"}>{coded(t, "sc", c.change)}</Badge>
                <span className={hint}>{fmt(c.changed_at, lang)}</span>
              </div>
              <Fields>
                <F label={t("sc_before")}>{side(c.old_date, c.old_time, c.old_annual, c.old_timezone)}</F>
                <F label={t("sc_after")}>{side(c.new_date, c.new_time, c.new_annual, c.new_timezone)}</F>
              </Fields>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function CalendarEventPage({ eventId, search, setSearch }: PageProps & { eventId: string }) {
  const { t, lang } = useCal();
  const load = useServerFn(loadCalendarEventFn);
  const q = useCalQuery(["event", eventId], () => load({ data: { eventId } }));
  return (
    <Shell t={t} title={t("event_title")} back={<BackLink to="customers" t={t} />}>
      <Loaded q={q} t={t}>
        {(d) => (
          <div className="space-y-4">
            {d.event ? (
              <section className={card}>
                <p className="whitespace-pre-wrap break-words text-sm font-medium text-foreground">{calText(d.event)}</p>
                <Fields>
                  <F label={t("event_id")}><Id value={d.event.id} /></F>
                  <F label={t("user_id")}>
                    <Link to="/admin/greeting-calendar/customers/$userId" params={{ userId: d.event.user_id }} className={link}><Id value={d.event.user_id} /></Link>
                  </F>
                  <F label={t("created_at")}>{fmt(d.event.created_at, lang)}</F>
                  <F label={t("scheduled_date")}>{d.event.reminder_date} · {d.event.reminder_time.slice(0, 5)}</F>
                  <F label={t("repeat")}>{t(d.event.repeats_annually ? "annual" : "once")}</F>
                  <F label={t("schedule_set")}>{fmt(d.event.schedule_set_at, lang)}</F>
                  <F label={t("next_reminder")}>{fmt(d.event.next_reminder_at, lang) ?? t("none")}</F>
                  <F label={t("total_submitted")}>{d.event.reminder_count}</F>
                </Fields>
              </section>
            ) : (
              <section className={card}>
                <p className="text-sm text-foreground">{t("event_deleted")}</p>
                <Fields><F label={t("event_id")}><Id value={d.eventId} /></F></Fields>
              </section>
            )}
            <ScheduleChanges changes={d.changes} t={t} lang={lang} />
            <section className="space-y-2">
              <h2 className={heading}>{t("event_occurrences")}</h2>
              <p className={hint}>{t("annual_separate")}</p>
              <OccurrenceList t={t} lang={lang} page={pageOf(search)} onPage={(next) => setSearch({ page: next > 1 ? next : undefined })}
                filters={{ status: null, trouble: null, user: null, event: d.eventId, from: null, to: null }} />
            </section>
          </div>
        )}
      </Loaded>
    </Shell>
  );
}

export function CalendarOccurrencePage({ occurrenceId }: { occurrenceId: string }) {
  const { t, lang } = useCal();
  const load = useServerFn(loadCalendarOccurrenceFn);
  const q = useCalQuery(["occurrence", occurrenceId], () => load({ data: { occurrenceId } }));
  return (
    <Shell t={t} title={t("occurrence_title")} back={<BackLink to="customers" t={t} />}>
      <Loaded q={q} t={t}>
        {(d) => {
          if (!d) return <p className={`${card} ${hint}`}>{t("not_found")}</p>;
          const count = (...statuses: string[]) => d.notifications.filter((n) => statuses.includes(n.status)).length;
          return (
            <div className="space-y-4">
              <ul><OccurrenceCard o={d.occurrence} t={t} lang={lang} /></ul>
              <section className={card}>
                <h2 className={heading}>{t("occurrence_details")}</h2>
                <Fields>
                  <F label={t("created_at")}>{d.event ? fmt(d.event.created_at, lang) : t("event_deleted_short")}</F>
                  <F label={t("schedule_set")}>{d.event ? fmt(d.event.schedule_set_at, lang) : t("na")}</F>
                  <F label={t("timezone")}>{d.occurrence.timezone}</F>
                  <F label={t("day_end")}>{fmt(d.occurrence.ends_at, lang, d.occurrence.timezone)}</F>
                  <F label={t("n_scheduled")}>{d.notifications.length}</F>
                  <F label={t("n_submitted")}>{d.occurrence.submitted_count}</F>
                  <F label={t("n_before_stop")}>{d.occurrence.submitted_count}</F>
                  <F label={t("n_failed")}>{count("failed")}</F>
                  <F label={t("n_missed")}>{count("missed", "expired")}</F>
                  <F label={t("n_unconfirmed")}>{count("unknown")}</F>
                  <F label={t("acknowledged_at")}>
                    {fmt(d.occurrence.acknowledged_at, lang, d.occurrence.timezone) ?? t("no_ack")}
                    {d.occurrence.acknowledged_via ? ` · ${t(`via_${d.occurrence.acknowledged_via}`)}` : ""}
                  </F>
                  <F label={t("stop_reason")}>{coded(t, "reason", d.occurrence.stop_reason) ?? t("running")}</F>
                </Fields>
              </section>
              <section className="space-y-2">
                <h2 className={heading}>{t("occurrence_notifications")}</h2>
                {d.notifications.length === 0 ? <p className={`${card} ${hint}`}>{t("empty")}</p> : (
                  <ul className="space-y-3">
                    {d.notifications.map((n) => (
                      <NotificationCard key={n.id} n={n} t={t} lang={lang} links={false} attempts={d.attempts.filter((a) => a.notification_id === n.id)} />
                    ))}
                  </ul>
                )}
              </section>
            </div>
          );
        }}
      </Loaded>
    </Shell>
  );
}

export function CalendarFailuresPage({ search, setSearch }: PageProps) {
  const { t, lang } = useCal();
  const bounds = useBounds(search, "all");
  const view = pickOne(search.view, ["occurrences", "notifications", "incidents"] as const) ?? "occurrences";
  const page = pageOf(search);
  const onPage = (next: number) => setSearch({ page: next > 1 ? next : undefined });
  const stats = useServerFn(loadCalendarStatsFn);
  const incidents = useServerFn(listCalendarIncidentsFn);
  const statsQ = useCalQuery(["stats", bounds.from, bounds.to], () => stats({ data: { from: bounds.from, to: bounds.to } }));
  const incidentsQ = useCalQuery(["incidents"], () => incidents(), { enabled: view === "incidents" });
  return (
    <Shell t={t} title={t("nav_failures")} intro={t("failures_intro")}>
      <RangeBar t={t} search={search} setSearch={setSearch} fallback="all" />
      <Loaded q={statsQ} t={t}>
        {(s) => (
          <div className={tiles}>
            <Tile label={t("st_affected")} value={s.occurrences.affected} tone={s.occurrences.affected > 0 ? "bad" : undefined} />
            <Tile label={t("st_affected_customers")} value={s.occurrences.affected_customers} />
            <Tile label={t("st_failed")} value={s.notifications.failed} />
            <Tile label={t("st_unknown")} value={s.notifications.unknown} />
            <Tile label={t("st_missed")} value={s.notifications.missed} />
            <Tile label={t("st_expired")} value={s.notifications.expired} />
          </div>
        )}
      </Loaded>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("view")}>
        {(["occurrences", "notifications", "incidents"] as const).map((v) => (
          <button key={v} type="button" aria-pressed={view === v} className={chip(view === v)} onClick={() => setSearch({ view: v, page: undefined })}>{t(`fail_view_${v}`)}</button>
        ))}
      </div>
      {view === "occurrences" && (
        <OccurrenceList t={t} lang={lang} page={page} onPage={onPage}
          filters={{ status: null, trouble: "affected", user: null, event: null, from: bounds.from, to: bounds.to }} />
      )}
      {view === "notifications" && (
        <NotificationList t={t} lang={lang} page={page} onPage={onPage}
          filters={{ status: "trouble", user: null, event: null, occurrence: null, from: bounds.from, to: bounds.to }} />
      )}
      {view === "incidents" && (
        <Loaded q={incidentsQ} t={t}>
          {(rows) => rows.length === 0 ? <p className={`${card} ${hint}`}>{t("empty")}</p> : (
            <ul className="space-y-3">
              {rows.map((i) => (
                <li key={i.id} className={card}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-foreground">{coded(t, "incident", i.kind)}</span>
                    <Badge tone={i.status === "open" ? (i.severity === "critical" ? "bad" : "warn") : "muted"}>{t(`incident_${i.status}`)}</Badge>
                  </div>
                  <Fields>
                    <F label={t("first_seen")}>{fmt(i.first_seen_at, lang)}</F>
                    <F label={t("last_seen")}>{fmt(i.last_seen_at, lang)}</F>
                    <F label={t("hits")}>{i.hits}</F>
                    <F label={t("resolved_at")}>{fmt(i.resolved_at, lang) ?? t("none")}</F>
                  </Fields>
                  {i.detail !== "{}" && <p className="mt-2 break-all font-mono text-[11px] text-muted-foreground">{i.detail}</p>}
                </li>
              ))}
            </ul>
          )}
        </Loaded>
      )}
    </Shell>
  );
}

export function CalendarUnacknowledgedPage({ search, setSearch }: PageProps) {
  const { t, lang } = useCal();
  const bounds = useBounds(search, "all");
  const trouble = pickOne(search.trouble, CAL_TROUBLE) ?? "clean";
  const stats = useServerFn(loadCalendarStatsFn);
  const statsQ = useCalQuery(["stats", bounds.from, bounds.to], () => stats({ data: { from: bounds.from, to: bounds.to } }));
  return (
    <Shell t={t} title={t("nav_unacknowledged")} intro={t("unack_intro")}>
      <RangeBar t={t} search={search} setSearch={setSearch} fallback="all" />
      <Loaded q={statsQ} t={t}>
        {(s) => (
          <div className={tiles}>
            <Tile label={t("st_unacknowledged")} value={s.occurrences.unacknowledged} />
            <Tile label={t("st_unack_affected")} value={s.occurrences.unacknowledged_affected} tone={s.occurrences.unacknowledged_affected > 0 ? "warn" : undefined} />
          </div>
        )}
      </Loaded>
      <div className="flex flex-wrap gap-1.5">
        {CAL_TROUBLE.slice().reverse().map((v) => (
          <button key={v} type="button" aria-pressed={trouble === v} className={chip(trouble === v)} onClick={() => setSearch({ trouble: v, page: undefined })}>{t(`unack_${v}`)}</button>
        ))}
      </div>
      <OccurrenceList t={t} lang={lang} delivery page={pageOf(search)} onPage={(next) => setSearch({ page: next > 1 ? next : undefined })}
        filters={{ status: "completed_unacknowledged", trouble, user: null, event: null, from: bounds.from, to: bounds.to }} />
    </Shell>
  );
}

export function CalendarNotificationsPage({ search, setSearch }: PageProps) {
  const { t, lang } = useCal();
  const bounds = useBounds(search, "all");
  const status = pickOne(search.status, CAL_NOTIFICATION_FILTER_KEYS);
  const [user, setUser] = useState(search.user ?? "");
  const [bad, setBad] = useState(false);
  function applyUser(e: FormEvent) {
    e.preventDefault();
    const id = user.trim().toLowerCase();
    if (id && !CAL_UUID.test(id)) { setBad(true); return; }
    setBad(false);
    setSearch({ user: id || undefined, page: undefined });
  }
  return (
    <Shell t={t} title={t("nav_notifications")} intro={t("notifications_intro")}>
      <RangeBar t={t} search={search} setSearch={setSearch} fallback="all" />
      <div className={`${card} grid gap-3 md:grid-cols-[auto_minmax(0,1fr)] md:items-end`}>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {t("status")}
          <select className={field} value={status ?? ""} onChange={(e) => setSearch({ status: e.target.value || undefined, page: undefined })}>
            <option value="">{t("any")}</option>
            {CAL_NOTIFICATION_FILTER_KEYS.map((s) => <option key={s} value={s}>{t(`flt_${s}`)}</option>)}
          </select>
        </label>
        <form onSubmit={applyUser} className="min-w-0">
          <label htmlFor="gcal-ntf-user" className="text-xs text-muted-foreground">{t("user_id")}</label>
          <div className="mt-1 grid grid-cols-[minmax(0,1fr)_auto] gap-2">
            <input id="gcal-ntf-user" className={`${field} min-w-0 font-mono`} value={user} aria-invalid={bad} onChange={(e) => setUser(e.target.value)} />
            <button type="submit" className="shrink-0 rounded-md border border-border/60 bg-background px-3 py-2 text-xs text-foreground">{t("apply")}</button>
          </div>
          {bad && <p role="alert" className="mt-1 text-xs text-destructive">{t("search_user_bad")}</p>}
        </form>
        {(search.event || search.occurrence) && (
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground md:col-span-2">
            {search.event && <span>{t("event_id")}: <Id value={search.event} /></span>}
            {search.occurrence && <span>{t("occurrence_id")}: <Id value={search.occurrence} /></span>}
            <button type="button" className={link} onClick={() => setSearch({ event: undefined, occurrence: undefined, page: undefined })}>{t("clear")}</button>
          </p>
        )}
      </div>
      <p className={hint}>{t("notifications_note")}</p>
      <NotificationList t={t} lang={lang} page={pageOf(search)} onPage={(next) => setSearch({ page: next > 1 ? next : undefined })}
        filters={{ status, user: search.user ?? null, event: search.event ?? null, occurrence: search.occurrence ?? null, from: bounds.from, to: bounds.to }} />
    </Shell>
  );
}
