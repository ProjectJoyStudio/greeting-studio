import { useEffect, useMemo, useState, type FormEvent } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { BellOff, CalendarDays, ChevronLeft, ChevronRight, Info, KeyRound, Plus, Repeat } from "lucide-react";

import { DashboardPageHeader } from "@/components/dashboard/DashboardLayout";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/lib/auth/AuthContext";
import type { CalendarAccess, CalendarAccessError } from "@/lib/greeting-calendar/access-model";
import { activateCalendarAccessFn, loadCalendarAccessFn, setCalendarAutoRenewFn } from "@/lib/greeting-calendar/access.functions";
import {
  acknowledgeGreetingCalendarEventFn, deleteGreetingCalendarEventFn, loadGreetingCalendarFn, saveGreetingCalendarEventFn, setGreetingCalendarTimezoneFn,
} from "@/lib/greeting-calendar/calendar.functions";
import {
  CALENDAR_MESSAGE_MAX, daysInMonth, nextOccurrence, occurrenceInYear, partsOf, todayIn, ymd,
  type CalendarData, type CalendarEvent, type CalendarSaveError,
} from "@/lib/greeting-calendar/model";
import { useI18n } from "@/lib/i18n";

// Greeting Calendar: the signed-in customer's own reminder events. Reminders only —
// nothing here sends a greeting.
export const Route = createFileRoute("/dashboard/calendar")({
  head: () => ({
    meta: [
      { title: "Greeting Calendar — Project Joy" },
      { name: "description", content: "Your reminder dates for greetings at Project Joy." },
      { property: "og:title", content: "Greeting Calendar — Project Joy" },
      { property: "og:description", content: "Your reminder dates for greetings at Project Joy." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: GreetingCalendarPage,
});

const QUERY_KEY = ["greeting-calendar"];
const ACCESS_KEY = ["greeting-calendar-access"];
type Loaded = Extract<CalendarData, { ok: true }>;
type Editing = { event: CalendarEvent | null; date: string };

function deviceTimezone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

function GreetingCalendarPage() {
  const { t, lang } = useI18n();
  const { status, isAuthenticated } = useAuth();
  const load = useServerFn(loadGreetingCalendarFn);
  const calendar = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => load({ data: { deviceTimezone: deviceTimezone(), language: lang } }),
    enabled: isAuthenticated,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const failed = calendar.isError || calendar.data?.ok === false;
  const loadAccess = useServerFn(loadCalendarAccessFn);
  const access = useQuery({
    queryKey: ACCESS_KEY,
    queryFn: () => loadAccess(),
    enabled: isAuthenticated,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const accessData = access.data?.ok ? access.data.access : null;

  return (
    <div>
      <DashboardPageHeader titleKey="calendar_title" subtitleKey="calendar_sub" />
      <p className="mb-6 flex items-start gap-3 rounded-2xl border border-primary/40 bg-primary/[0.06] px-4 py-3 text-sm text-foreground">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        <span>{t("calendar_manual_note")}</span>
      </p>

      {status === "unauthenticated" ? (
        <p className="rounded-2xl border border-border/60 bg-card/70 p-6 text-sm text-muted-foreground">
          <span>{t("calendar_signin")}</span>{" "}
          <Link to="/login" className="font-medium text-foreground underline underline-offset-4">{t("calendar_login")}</Link>
        </p>
      ) : failed ? (
        <div role="alert" className="rounded-2xl border border-destructive/40 bg-card/70 p-6 text-sm text-foreground">
          <span>{t("calendar_load_error")}</span>{" "}
          <button type="button" onClick={() => void calendar.refetch()} className="font-medium underline underline-offset-4">
            {t("calendar_retry")}
          </button>
        </div>
      ) : calendar.data?.ok ? (
        <div className="space-y-6">
          {accessData ? (
            <AccessCard access={accessData} />
          ) : access.isPending ? (
            <div className="h-24 animate-pulse rounded-3xl border border-border/60 bg-card/50" aria-busy="true" />
          ) : (
            <div role="alert" className="rounded-2xl border border-destructive/40 bg-card/70 p-4 text-sm text-foreground">
              <span>{t("calendar_access_load_error")}</span>{" "}
              <button type="button" onClick={() => void access.refetch()} className="font-medium underline underline-offset-4">
                {t("calendar_retry")}
              </button>
            </div>
          )}
          <CalendarBoard data={calendar.data} canEdit={accessData?.active ?? false} messageMax={accessData?.messageMax ?? CALENDAR_MESSAGE_MAX} />
        </div>
      ) : (
        <div className="h-80 animate-pulse rounded-3xl border border-border/60 bg-card/50" aria-busy="true" />
      )}
    </div>
  );
}

function CalendarBoard({ data, canEdit, messageMax }: { data: Loaded; canEdit: boolean; messageMax: number }) {
  const { t, lang } = useI18n();
  const today = todayIn(data.timezone);
  const [view, setView] = useState(() => ({ y: partsOf(today).y, m: partsOf(today).m }));
  const [selected, setSelected] = useState(today);
  const [editing, setEditing] = useState<Editing | null>(null);

  const utcDate = (date: string) => { const p = partsOf(date); return new Date(Date.UTC(p.y, p.m - 1, p.d)); };
  const monthTitle = new Intl.DateTimeFormat(lang, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(view.y, view.m - 1, 1)));
  const longDate = (date: string) => new Intl.DateTimeFormat(lang, { day: "numeric", month: "long", year: "numeric", weekday: "short", timeZone: "UTC" }).format(utcDate(date));
  const weekdays = useMemo(() => {
    const format = new Intl.DateTimeFormat(lang, { weekday: "short", timeZone: "UTC" });
    return Array.from({ length: 7 }, (_, i) => format.format(new Date(Date.UTC(2024, 0, 1 + i))));
  }, [lang]);

  // Events of the shown month, by date.
  const byDate = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const event of data.events) {
      const on = occurrenceInYear(event, view.y);
      if (!on || partsOf(on).m !== view.m) continue;
      map.set(on, [...(map.get(on) ?? []), event]);
    }
    return map;
  }, [data.events, view.y, view.m]);

  const upcoming = useMemo(() => data.events
    .map((event) => ({ event, on: nextOccurrence(event, today) }))
    .filter((row): row is { event: CalendarEvent; on: string } => row.on !== null)
    .sort((a, b) => (a.on + a.event.time).localeCompare(b.on + b.event.time))
    .slice(0, 20), [data.events, today]);

  const offset = (new Date(Date.UTC(view.y, view.m - 1, 1)).getUTCDay() + 6) % 7;
  const cells: (string | null)[] = [
    ...Array.from({ length: offset }, () => null),
    ...Array.from({ length: daysInMonth(view.y, view.m) }, (_, i) => ymd(view.y, view.m, i + 1)),
  ];
  const shift = (by: number) => setView((v) => {
    const index = v.y * 12 + (v.m - 1) + by;
    return { y: Math.floor(index / 12), m: (index % 12) + 1 };
  });
  const selectedEvents = selected.slice(0, 7) === ymd(view.y, view.m, 1).slice(0, 7) ? byDate.get(selected) ?? [] : [];
  const selectedShown = selected.slice(0, 7) === ymd(view.y, view.m, 1).slice(0, 7);

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <section className="min-w-0 rounded-3xl border border-border/60 bg-card/70 p-4 backdrop-blur sm:p-6">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
          <h2 className="truncate font-display text-xl font-semibold capitalize text-foreground">{monthTitle}</h2>
          <div className="flex items-center gap-1">
            <Button type="button" variant="ghost" size="icon" aria-label={t("calendar_prev")} onClick={() => shift(-1)}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button
              type="button" variant="outline" size="sm"
              onClick={() => { setView({ y: partsOf(today).y, m: partsOf(today).m }); setSelected(today); }}
            >
              {t("calendar_today")}
            </Button>
            <Button type="button" variant="ghost" size="icon" aria-label={t("calendar_next")} onClick={() => shift(1)}>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-7 gap-1 text-center text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {weekdays.map((name) => <div key={name} className="py-1">{name}</div>)}
        </div>
        <div className="mt-1 grid grid-cols-7 gap-1">
          {cells.map((date, index) => {
            if (!date) return <div key={`blank-${index}`} />;
            const events = byDate.get(date) ?? [];
            const isToday = date === today;
            const isSelected = date === selected;
            return (
              <button
                key={date}
                type="button"
                onClick={() => setSelected(date)}
                aria-pressed={isSelected}
                aria-label={longDate(date)}
                className={`flex aspect-square min-h-11 flex-col items-center justify-start gap-1 rounded-xl border p-1 text-sm transition sm:aspect-auto sm:min-h-20 sm:items-stretch ${
                  isSelected ? "border-primary bg-primary/10 text-foreground" : "border-transparent hover:bg-secondary"
                }`}
              >
                <span className={`inline-flex h-6 w-6 items-center justify-center self-center rounded-full text-xs sm:self-start ${isToday ? "bg-primary font-semibold text-primary-foreground" : "text-foreground"}`}>
                  {partsOf(date).d}
                </span>
                {events.length > 0 && <span className="h-1.5 w-1.5 rounded-full bg-primary sm:hidden" aria-hidden="true" />}
                <span className="hidden min-w-0 flex-col gap-0.5 sm:flex">
                  {events.slice(0, 2).map((event) => (
                    <span key={event.id} className="truncate rounded-md bg-primary/15 px-1.5 py-0.5 text-left text-[11px] leading-tight text-foreground">
                      {event.message}
                    </span>
                  ))}
                  {events.length > 2 && <span className="text-left text-[11px] text-muted-foreground">+{events.length - 2}</span>}
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-5 border-t border-border/60 pt-4">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
            <h3 className="truncate text-sm font-medium text-foreground">{selectedShown ? longDate(selected) : monthTitle}</h3>
            <Button type="button" size="sm" disabled={!canEdit} onClick={() => setEditing({ event: null, date: selectedShown ? selected : ymd(view.y, view.m, 1) })}>
              <Plus className="h-4 w-4" />
              <span>{t("calendar_add")}</span>
            </Button>
          </div>
          {selectedShown && (
            selectedEvents.length === 0 ? (
              <p className="mt-3 text-sm text-muted-foreground">{t("calendar_day_empty")}</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {selectedEvents.map((event) => (
                  <li key={event.id}><EventRow event={event} onOpen={() => setEditing({ event, date: event.date })} /></li>
                ))}
              </ul>
            )
          )}
        </div>
      </section>

      <div className="min-w-0 space-y-6">
        <section className="rounded-3xl border border-border/60 bg-card/70 p-4 backdrop-blur sm:p-6">
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-foreground">
            <CalendarDays className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>{t("calendar_upcoming")}</span>
          </h2>
          {upcoming.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">{t("calendar_upcoming_empty")}</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {upcoming.map(({ event, on }) => (
                <li key={event.id}><EventRow event={event} dateLabel={longDate(on)} onOpen={() => setEditing({ event, date: event.date })} /></li>
              ))}
            </ul>
          )}
        </section>
        <TimezoneCard data={data} />
      </div>

      <Dialog open={editing !== null} onOpenChange={(open) => { if (!open) setEditing(null); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          {editing && (
            <EventForm
              key={editing.event?.id ?? `new-${editing.date}`}
              editing={editing}
              messageMax={messageMax}
              onDone={() => setEditing(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

const ACCESS_ERROR: Record<CalendarAccessError, string> = {
  terms_changed: "calendar_access_err_terms",
  insufficient_credits: "calendar_access_err_credits",
  too_early: "calendar_access_err_failed",
  no_access: "calendar_access_err_failed",
  activations_closed: "calendar_access_closed",
  failed: "calendar_access_err_failed",
};

// Calendar access: activation, renewal and the automatic-renewal consent. The price and
// duration shown are the ones sent back with the request; the server refuses any other.
function AccessCard({ access }: { access: CalendarAccess }) {
  const { t, lang } = useI18n();
  const client = useQueryClient();
  const activate = useServerFn(activateCalendarAccessFn);
  const setAuto = useServerFn(setCalendarAutoRenewFn);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  // One key per intended activation, so a repeated click or retry is never charged twice.
  const [requestKey, setRequestKey] = useState<string | null>(null);
  useEffect(() => { setRequestKey(crypto.randomUUID()); }, []);

  const duration = (() => {
    try {
      return new Intl.NumberFormat(lang, { style: "unit", unit: "month", unitDisplay: "long" }).format(access.months);
    } catch {
      return String(access.months);
    }
  })();
  const day = (iso: string | null) => (iso ? new Intl.DateTimeFormat(lang, { day: "numeric", month: "long", year: "numeric" }).format(new Date(iso)) : "");
  const fill = (key: string) => t(key).replace("{price}", String(access.price)).replace("{duration}", duration).replace("{date}", day(access.expiresAt));
  const free = access.price === 0;
  const has = access.expiresAt !== null;

  const run = async (call: () => Promise<{ ok: true } | { ok: false; code: CalendarAccessError }>, after?: () => void) => {
    if (busy) return;
    setBusy(true);
    setErrorKey(null);
    try {
      const result = await call();
      if (result.ok) after?.();
      else setErrorKey(ACCESS_ERROR[result.code]);
    } catch {
      setErrorKey("calendar_access_err_failed");
    } finally {
      await Promise.all([client.invalidateQueries({ queryKey: ACCESS_KEY }), client.invalidateQueries({ queryKey: QUERY_KEY })]);
      setBusy(false);
    }
  };
  const grant = () => {
    if (!requestKey) return;
    void run(() => activate({ data: { price: access.price, months: access.months, key: requestKey } }), () => setRequestKey(crypto.randomUUID()));
  };
  const autoOn = () => {
    if (!consent) return;
    void run(() => setAuto({ data: { enabled: true, consent: true, price: access.price, months: access.months } }), () => setConsent(false));
  };
  const autoOff = () => void run(() => setAuto({ data: { enabled: false } }));

  return (
    <section className="rounded-3xl border border-border/60 bg-card/70 p-4 backdrop-blur sm:p-6">
      <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-foreground">
        <KeyRound className="h-4 w-4 text-primary" aria-hidden="true" />
        <span>{t("calendar_access_title")}</span>
      </h2>
      <p className={`mt-2 text-sm ${has && !access.active ? "text-destructive" : "text-foreground"}`}>
        <span>{fill(!has ? "calendar_access_none" : access.active ? "calendar_access_active" : "calendar_access_expired")}</span>
      </p>
      <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm">
        <div className="flex gap-2">
          <dt className="text-muted-foreground">{t("calendar_access_price")}</dt>
          <dd className="font-medium text-foreground"><span>{free ? t("calendar_access_free") : String(access.price)}</span></dd>
        </div>
        <div className="flex gap-2">
          <dt className="text-muted-foreground">{t("calendar_access_duration")}</dt>
          <dd className="font-medium text-foreground"><span>{duration}</span></dd>
        </div>
      </dl>
      <p className={!has && !access.activationsEnabled ? "mt-4 text-sm text-muted-foreground" : "hidden"}>
        <span>{t("calendar_access_closed")}</span>
      </p>
      <div className={access.canRenew && (has || access.activationsEnabled) ? "mt-4" : "hidden"}>
        <Button type="button" className="min-h-11 whitespace-normal" disabled={busy || !requestKey} onClick={grant}>
          <span>{fill(has ? (free ? "calendar_access_renew_free" : "calendar_access_renew_paid") : (free ? "calendar_access_activate_free" : "calendar_access_activate_paid"))}</span>
        </Button>
      </div>

      <div className={has ? "mt-5 border-t border-border/60 pt-4" : "hidden"}>
        <h3 className="text-sm font-medium text-foreground">{t("calendar_access_auto_title")}</h3>
        <p className={access.autoRenew && access.consentValid ? "mt-2 text-sm text-foreground" : "hidden"}>
          <span>{t("calendar_access_auto_on")}</span>{" "}
          <span>{fill(free ? "calendar_access_auto_terms_free" : "calendar_access_auto_terms_paid")}</span>
        </p>
        <p role="alert" className={access.autoRenew && !access.consentValid ? "mt-2 text-sm text-destructive" : "hidden"}>
          <span>{t("calendar_access_auto_stale")}</span>
        </p>
        <p className={access.autoRenew && access.renewalError ? "mt-2 text-sm text-destructive" : "hidden"}>
          <span>{t(access.renewalError === "insufficient_credits" ? "calendar_access_renewal_credits" : "calendar_access_renewal_failed")}</span>
        </p>
        <div className={access.autoRenew && access.consentValid ? "hidden" : "mt-3 space-y-3"}>
          <label className="flex items-start gap-2 text-sm text-foreground">
            <input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={consent} disabled={busy} onChange={(e) => setConsent(e.target.checked)} />
            <span>{fill(free ? "calendar_access_auto_consent_free" : "calendar_access_auto_consent_paid")}</span>
          </label>
          <Button type="button" variant="outline" size="sm" className="min-h-11 whitespace-normal" disabled={busy || !consent} onClick={autoOn}>
            <span>{t("calendar_access_auto_on_btn")}</span>
          </Button>
        </div>
        <div className={access.autoRenew ? "mt-3" : "hidden"}>
          <Button type="button" variant="ghost" size="sm" className="min-h-11 whitespace-normal" disabled={busy} onClick={autoOff}>
            <span>{t("calendar_access_auto_off_btn")}</span>
          </Button>
        </div>
      </div>
      <p role="alert" className={errorKey ? "mt-3 text-sm text-destructive" : "hidden"}><span>{errorKey ? t(errorKey) : ""}</span></p>
    </section>
  );
}

function EventRow({ event, dateLabel, onOpen }: { event: CalendarEvent; dateLabel?: string; onOpen: () => void }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const acknowledge = useServerFn(acknowledgeGreetingCalendarEventFn);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<"done" | "error" | null>(null);

  const stop = async () => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    try {
      const result = await acknowledge({ data: { id: event.id } });
      setNote(result === "failed" ? "error" : "done");
      if (result !== "failed") await client.invalidateQueries({ queryKey: QUERY_KEY });
    } catch {
      setNote("error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-border/60 bg-background/60">
      <button
        type="button"
        onClick={onOpen}
        className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-xl px-3 py-2 text-left transition hover:bg-secondary"
      >
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-foreground">{event.message}</span>
          {dateLabel && <span className="block truncate text-xs text-muted-foreground">{dateLabel}</span>}
        </span>
        <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
          {event.annual && <Repeat className="h-3.5 w-3.5" aria-label={t("calendar_every_year")} />}
          <span className="tabular-nums text-foreground">{event.time}</span>
        </span>
      </button>
      {(event.remindersActive || note) && (
        <div className="border-t border-border/60 px-3 py-2">
          {event.remindersActive && (
            <>
              <p className="mb-2 text-xs text-muted-foreground"><span>{t("calendar_ack_running")}</span></p>
              <Button type="button" size="sm" className="min-h-11 w-full whitespace-normal" disabled={busy} onClick={() => void stop()}>
                <BellOff className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t("calendar_ack_button")}</span>
              </Button>
            </>
          )}
          {note && (
            <p role="status" className={note === "error" ? "mt-2 text-xs text-destructive" : "text-xs text-muted-foreground"}>
              <span>{t(note === "error" ? "calendar_ack_error" : "calendar_ack_done")}</span>
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function TimezoneCard({ data }: { data: Loaded }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const save = useServerFn(setGreetingCalendarTimezoneFn);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const device = deviceTimezone();
  const zones = useMemo(() => {
    let all: string[] = [];
    try {
      const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
      all = intl.supportedValuesOf?.("timeZone") ?? [];
    } catch {
      all = [];
    }
    return Array.from(new Set([data.timezone, ...(device ? [device] : []), "UTC", ...all])).sort();
  }, [data.timezone, device]);

  const change = async (timezone: string, source: "device" | "manual") => {
    if (busy || (timezone === data.timezone && source === data.timezoneSource)) return;
    setBusy(true);
    setError(false);
    try {
      const result = await save({ data: { timezone, source } });
      if (!result.ok) setError(true);
      await client.invalidateQueries({ queryKey: QUERY_KEY });
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-3xl border border-border/60 bg-card/70 p-4 backdrop-blur sm:p-6">
      <Label htmlFor="calendar-timezone" className="text-sm font-medium text-foreground">{t("calendar_tz_label")}</Label>
      <select
        id="calendar-timezone"
        value={data.timezone}
        disabled={busy}
        onChange={(e) => void change(e.target.value, "manual")}
        className="mt-2 h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"
      >
        {zones.map((zone) => <option key={zone} value={zone}>{zone.replace(/_/g, " ")}</option>)}
      </select>
      <p className="mt-2 text-xs text-muted-foreground">
        <span>{t(data.timezoneSource === "manual" ? "calendar_tz_manual" : "calendar_tz_device")}</span>
        <span>{". "}</span>
        <span>{t("calendar_tz_hint")}</span>
      </p>
      <div className={device && device !== data.timezone ? "mt-3" : "hidden"}>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => { if (device) void change(device, "device"); }}>
          <span>{t("calendar_tz_use_device")}</span>
        </Button>
      </div>
      <p role="alert" className={error ? "mt-3 text-sm text-destructive" : "hidden"}>{t("calendar_tz_error")}</p>
    </section>
  );
}

const ERROR_KEY: Record<CalendarSaveError, string> = {
  limit: "calendar_err_limit",
  too_long: "calendar_err_too_long",
  access: "calendar_err_access",
  not_found: "calendar_err_not_found",
  timezone: "calendar_err_failed",
  failed: "calendar_err_failed",
};

function EventForm({ editing, messageMax, onDone }: { editing: Editing; messageMax: number; onDone: () => void }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const save = useServerFn(saveGreetingCalendarEventFn);
  const remove = useServerFn(deleteGreetingCalendarEventFn);
  const event = editing.event;
  const [message, setMessage] = useState(event?.message ?? "");
  const [date, setDate] = useState(editing.date);
  const [time, setTime] = useState(event?.time ?? "09:00");
  const [annual, setAnnual] = useState(event?.annual ?? false);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const finish = async (run: () => Promise<{ ok: true } | { ok: false; code: CalendarSaveError }>) => {
    if (busy) return;
    setBusy(true);
    setErrorKey(null);
    try {
      const result = await run();
      await client.invalidateQueries({ queryKey: QUERY_KEY });
      if (result.ok) onDone();
      else setErrorKey(ERROR_KEY[result.code]);
    } catch {
      setErrorKey("calendar_err_failed");
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!message.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}/.test(time)) {
      setErrorKey("calendar_err_required");
      return;
    }
    void finish(() => save({
      data: { id: event?.id ?? null, message: message.trim(), date, time: time.slice(0, 5), annual },
    }));
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <DialogHeader>
        <DialogTitle>{t(event ? "calendar_edit_title" : "calendar_new_title")}</DialogTitle>
        <DialogDescription>{t("calendar_form_desc")}</DialogDescription>
      </DialogHeader>

      <div className="space-y-1.5">
        <Label htmlFor="calendar-message">{t("calendar_f_message")}</Label>
        <Textarea id="calendar-message" rows={3} value={message} maxLength={Math.max(messageMax, event?.message.length ?? 0)} onChange={(e) => setMessage(e.target.value)} />
        <p className="text-xs text-muted-foreground">{t("calendar_f_message_hint")}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="calendar-date">{t("calendar_f_date")}</Label>
          <Input id="calendar-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="calendar-time">{t("calendar_f_time")}</Label>
          <Input id="calendar-time" type="time" step={60} value={time} onChange={(e) => setTime(e.target.value)} />
        </div>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-xl border border-border/60 px-3 py-2">
        <Label htmlFor="calendar-annual" className="min-w-0">{t("calendar_f_annual")}</Label>
        <Switch id="calendar-annual" checked={annual} onCheckedChange={setAnnual} />
      </div>
      <p className="rounded-xl bg-secondary px-3 py-2 text-xs text-muted-foreground">{t("calendar_manual_note")}</p>
      <p role="alert" className={errorKey ? "text-sm text-destructive" : "hidden"}>{errorKey ? t(errorKey) : ""}</p>

      <div className={confirmDelete ? "rounded-xl border border-destructive/40 p-3" : "hidden"}>
        <p className="text-sm text-foreground">{t("calendar_delete_confirm")}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button type="button" variant="destructive" size="sm" disabled={busy} onClick={() => { if (event) void finish(() => remove({ data: { id: event.id } })); }}>
            <span>{t("calendar_delete_yes")}</span>
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setConfirmDelete(false)}>
            <span>{t("calendar_cancel")}</span>
          </Button>
        </div>
      </div>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className={event && !confirmDelete ? "" : "hidden"}>
          <Button type="button" variant="ghost" className="text-destructive" disabled={busy} onClick={() => setConfirmDelete(true)}>
            <span>{t("calendar_delete")}</span>
          </Button>
        </div>
        <div className="flex flex-col-reverse gap-2 sm:ml-auto sm:flex-row">
          <Button type="button" variant="outline" disabled={busy} onClick={onDone}><span>{t("calendar_cancel")}</span></Button>
          <Button type="submit" disabled={busy}><span>{t("calendar_save")}</span></Button>
        </div>
      </div>
    </form>
  );
}
