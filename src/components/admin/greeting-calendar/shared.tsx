// Shared pieces of the Greeting Calendar administration pages: page frame,
// period filter, pager, status badges and the read-only lists reused by
// several pages. Nothing here writes; every list is filtered and paged on the server.
import { useCallback, useMemo, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { Lang } from "@/lib/i18n/types";
import {
  CAL_RANGES, effectiveRange, notificationState, occurrenceAffected, rangeBounds,
  type CalAttempt, type CalNotification, type CalNotificationFilter, type CalOccurrence, type CalOccurrenceStatus, type CalPatch,
  type CalRange, type CalResult, type CalSearch, type CalTrouble,
} from "@/lib/greeting-calendar/admin-model";
import { listCalendarNotificationsFn, listCalendarOccurrencesFn } from "@/lib/greeting-calendar/admin.functions";
import { gcal } from "./i18n";

export type Tr = (key: string) => string;
export type PageProps = { search: CalSearch; setSearch: (patch: CalPatch) => void };

export const card = "rounded-2xl border border-border/60 bg-card/90 p-4 shadow-sm";
export const hint = "text-xs text-muted-foreground";
export const field = "h-9 rounded-md border border-border/60 bg-background px-2 text-sm text-foreground";
export const link = "text-primary underline-offset-4 hover:underline";
export const chip = (on: boolean) =>
  `rounded-full border px-3 py-1 text-xs transition ${on ? "border-primary bg-primary/10 text-primary" : "border-border/60 bg-background text-muted-foreground hover:text-foreground"}`;

export function useCal(): { t: Tr; lang: Lang } {
  const { lang } = useI18n();
  const t = useCallback((key: string) => gcal(lang as Lang, key), [lang]);
  return { t, lang: lang as Lang };
}

/** A translated code, or the stored code itself when there is no translation for it. */
export const coded = (t: Tr, prefix: string, code: string | null): string | null => {
  if (!code) return null;
  const label = t(`${prefix}_${code}`);
  return label === `${prefix}_${code}` ? code : label;
};

export function fmt(iso: string | null | undefined, lang: Lang, timeZone?: string): string | null {
  if (!iso) return null;
  try {
    return new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short", ...(timeZone ? { timeZone } : {}) }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function Shell({ t, title, intro, back, actions, children }: {
  t: Tr; title: string; intro?: string | undefined; back?: ReactNode; actions?: ReactNode; children: ReactNode;
}) {
  return (
    <div className="mx-auto w-full max-w-6xl space-y-4">
      {back === undefined ? <BackLink to="home" t={t} /> : back}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
        <div className="min-w-0">
          <h1 className="font-[Fraunces] text-2xl font-semibold text-foreground">{title}</h1>
          {intro && <p className={`${hint} mt-1 max-w-3xl`}>{intro}</p>}
        </div>
        {actions}
      </div>
      {children}
    </div>
  );
}

const backClass = "inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground";
export function BackLink({ to, t }: { to: "home" | "customers"; t: Tr }) {
  return to === "home"
    ? <Link to="/admin/greeting-calendar" className={backClass}><ArrowLeft className="h-3.5 w-3.5" /> {t("back_home")}</Link>
    : <Link to="/admin/greeting-calendar/customers" className={backClass}><ArrowLeft className="h-3.5 w-3.5" /> {t("back_customers")}</Link>;
}

export function useCalQuery<T>(key: readonly unknown[], run: () => Promise<CalResult<T>>, options: { refreshMs?: number; enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ["greeting-calendar-admin", ...key],
    queryFn: run,
    staleTime: 15_000,
    enabled: options.enabled ?? true,
    ...(options.refreshMs ? { refetchInterval: options.refreshMs, refetchIntervalInBackground: false } : {}),
  });
}

export function Loaded<T>({ q, t, children }: { q: UseQueryResult<CalResult<T>>; t: Tr; children: (data: T) => ReactNode }) {
  if (q.isPending) return <p className={hint}>{t("loading")}</p>;
  const result = q.data;
  if (!result || !result.ok) {
    return (
      <div role="alert" className={`${card} text-sm text-destructive`}>
        <p>{t(result && !result.ok && result.code === "forbidden" ? "forbidden" : "unavailable")}</p>
        <button type="button" className="mt-2 rounded-md border border-border/60 bg-background px-3 py-1.5 text-xs text-foreground" onClick={() => void q.refetch()}>
          {t("retry")}
        </button>
      </div>
    );
  }
  return <>{children(result.data)}</>;
}

export function Tile({ label, value, note, tone }: { label: string; value: ReactNode; note?: string | undefined; tone?: "bad" | "warn" | undefined }) {
  const color = tone === "bad" ? "text-destructive" : tone === "warn" ? "text-amber-700" : "text-foreground";
  return (
    <div className={`${card} h-full`}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`mt-1 text-2xl font-semibold tabular-nums ${color}`}>{value}</p>
      {note && <p className="mt-1 text-[11px] text-muted-foreground">{note}</p>}
    </div>
  );
}
export const tiles = "grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4";

export function Fields({ children }: { children: ReactNode }) {
  return <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3 lg:grid-cols-4">{children}</dl>;
}
export function F({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd className="break-words text-sm text-foreground">{children}</dd>
    </div>
  );
}
export const Id = ({ value }: { value: string }) => <code className="break-all text-[11px]">{value}</code>;

export function Badge({ tone, children }: { tone: "good" | "bad" | "warn" | "muted"; children: ReactNode }) {
  const color = tone === "good" ? "bg-primary/10 text-primary" : tone === "bad" ? "bg-destructive/10 text-destructive"
    : tone === "warn" ? "bg-amber-500/15 text-amber-700" : "bg-muted text-muted-foreground";
  return <span className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${color}`}>{children}</span>;
}

export function RangeBar({ t, search, setSearch, fallback }: PageProps & { t: Tr; fallback: CalRange }) {
  const current = effectiveRange(search, fallback);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {CAL_RANGES.map((r) => (
        <button key={r} type="button" aria-pressed={current === r} className={chip(current === r)}
          onClick={() => setSearch({ range: r, page: undefined, ...(r === "custom" ? {} : { from: undefined, to: undefined }) })}>
          {t(`range_${r}`)}
        </button>
      ))}
      {current === "custom" && (
        <>
          <label className="flex items-center gap-1 text-xs text-muted-foreground">
            {t("from")} <input type="date" className={field} value={search.from ?? ""} onChange={(e) => setSearch({ from: e.target.value || undefined, page: undefined })} />
          </label>
          <label className="flex items-center gap-1 text-xs text-muted-foreground">
            {t("to")} <input type="date" className={field} value={search.to ?? ""} onChange={(e) => setSearch({ to: e.target.value || undefined, page: undefined })} />
          </label>
        </>
      )}
    </div>
  );
}

export function useBounds(search: CalSearch, fallback: CalRange) {
  const range = effectiveRange(search, fallback);
  return useMemo(() => ({ range, ...rangeBounds(range, search.from, search.to) }), [range, search.from, search.to]);
}

/** The period of the current page, to carry into a linked list. */
export function periodOf(search: CalSearch, fallback: CalRange): CalSearch {
  const range = effectiveRange(search, fallback);
  return { range, ...(range === "custom" && search.from ? { from: search.from } : {}), ...(range === "custom" && search.to ? { to: search.to } : {}) };
}

export function Pager({ t, page, pageSize, total, onPage }: { t: Tr; page: number; pageSize: number; total: number; onPage: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const button = "rounded-md border border-border/60 bg-background px-3 py-1.5 text-xs text-foreground disabled:opacity-40";
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
      <span>{t("records")}: {total} · {t("page")} {Math.min(page, pages)} / {pages}</span>
      <span className="flex gap-2">
        <button type="button" className={button} disabled={page <= 1} onClick={() => onPage(page - 1)}>{t("prev")}</button>
        <button type="button" className={button} disabled={page >= pages} onClick={() => onPage(page + 1)}>{t("next")}</button>
      </span>
    </div>
  );
}

const occurrenceTone = (status: string) => (status === "active" || status === "acknowledged" ? "good" : status === "missed" ? "bad" : "muted");

export function OccurrenceCard({ o, t, lang, children }: { o: CalOccurrence; t: Tr; lang: Lang; children?: ReactNode }) {
  return (
    <li className={card}>
      <div className="flex flex-wrap items-center gap-2">
        <Link to="/admin/greeting-calendar/occurrences/$occurrenceId" params={{ occurrenceId: o.id }} className={`min-w-0 text-sm font-medium ${link}`}>
          {o.recipient_name} · {o.occasion}
        </Link>
        <Badge tone={occurrenceTone(o.status)}>{coded(t, "occ", o.status)}</Badge>
        {occurrenceAffected(o) && <Badge tone="bad">{t("affected")}</Badge>}
      </div>
      <Fields>
        <F label={t("user_id")}>
          <Link to="/admin/greeting-calendar/customers/$userId" params={{ userId: o.user_id }} className={link}><Id value={o.user_id} /></Link>
        </F>
        <F label={t("occ_date")}>{o.occurrence_date} · {o.timezone}</F>
        <F label={t("first_reminder")}>{fmt(o.first_reminder_at, lang, o.timezone)}</F>
        <F label={t("counts")}>{o.submitted_count} / {o.failed_count} / {o.missed_count}</F>
        <F label={t("last_notification")}>{fmt(o.last_submitted_at, lang) ?? t("none")}</F>
        <F label={t("stopped_at")}>{fmt(o.closed_at, lang) ?? t("running")}{o.stop_reason ? ` · ${coded(t, "reason", o.stop_reason)}` : ""}</F>
        <F label={t("acknowledged_at")}>{fmt(o.acknowledged_at, lang) ?? t("no_ack")}</F>
        {o.delivery_reported !== null && (
          <F label={t("delivery")}>{o.delivery_reported > 0 ? `${o.delivered ?? 0} / ${o.submitted_count}` : t("delivery_na")}</F>
        )}
        <F label={t("event_id")}>
          <Link to="/admin/greeting-calendar/events/$eventId" params={{ eventId: o.event_id }} className={link}><Id value={o.event_id} /></Link>
        </F>
        <F label={t("occurrence_id")}><Id value={o.id} /></F>
      </Fields>
      {children}
    </li>
  );
}

export type OccurrenceFilters = {
  status: CalOccurrenceStatus | null; trouble: CalTrouble | null; user: string | null; event: string | null; from: string | null; to: string | null;
};

export function OccurrenceList({ t, lang, filters, page, onPage, delivery = false }: {
  t: Tr; lang: Lang; filters: OccurrenceFilters; page: number; onPage: (page: number) => void; delivery?: boolean;
}) {
  const load = useServerFn(listCalendarOccurrencesFn);
  const q = useCalQuery(["occurrences", filters, page, delivery], () => load({ data: { ...filters, delivery, page } }));
  return (
    <Loaded q={q} t={t}>
      {(data) => (
        <div className="space-y-3">
          {data.rows.length === 0 ? <p className={`${card} ${hint}`}>{t("empty")}</p>
            : <ul className="space-y-3">{data.rows.map((o) => <OccurrenceCard key={o.id} o={o} t={t} lang={lang} />)}</ul>}
          <Pager t={t} page={data.page} pageSize={data.pageSize} total={data.total} onPage={onPage} />
        </div>
      )}
    </Loaded>
  );
}

const notificationTone = (state: string) =>
  state === "submitted" || state === "delivered" ? "good" : state === "failed" || state === "missed" || state === "expired" ? "bad"
    : state === "unconfirmed" || state === "retry" ? "warn" : "muted";

export function NotificationCard({ n, t, lang, attempts, links = true }: { n: CalNotification; t: Tr; lang: Lang; attempts?: CalAttempt[]; links?: boolean }) {
  const state = notificationState(n.status, n.scheduled_for, Date.now());
  return (
    <li className={card}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-foreground">{fmt(n.scheduled_for, lang)}</span>
        <Badge tone={notificationTone(state)}>{t(`ntf_${state}`)}</Badge>
        {n.stop_reason && <span className={hint}>{coded(t, "reason", n.stop_reason)}</span>}
      </div>
      <Fields>
        <F label={t("scheduled_for")}>{fmt(n.scheduled_for, lang)}</F>
        <F label={t("submitted_at")}>{fmt(n.submitted_at, lang) ?? t("not_submitted")}</F>
        <F label={t("provider_status")}>
          {n.submitted_at ? t("accepted") : state === "unconfirmed" ? t("ntf_unconfirmed") : t("not_accepted")}{n.provider ? ` · ${n.provider}` : ""}
        </F>
        <F label={t("message_id")}>{n.provider_message_id ? <Id value={n.provider_message_id} /> : t("na")}</F>
        <F label={t("delivery")}>{n.delivery_status ? `${n.delivery_status}${n.delivery_updated_at ? ` · ${fmt(n.delivery_updated_at, lang)}` : ""}` : t("delivery_na")}</F>
        <F label={t("attempts")}>{n.attempts}</F>
        <F label={t("customer_ack")}>{fmt(n.acknowledged_at, lang) ?? t("no_ack")}</F>
        {(n.last_error_kind || n.last_error) && <F label={t("last_error")}>{[n.last_error_kind, n.last_error].filter(Boolean).join(" · ")}</F>}
        {links && (
          <>
            <F label={t("user_id")}>
              <Link to="/admin/greeting-calendar/customers/$userId" params={{ userId: n.user_id }} className={link}><Id value={n.user_id} /></Link>
            </F>
            <F label={t("event_id")}>
              <Link to="/admin/greeting-calendar/events/$eventId" params={{ eventId: n.event_id }} className={link}><Id value={n.event_id} /></Link>
            </F>
            <F label={t("occurrence_id")}>
              <Link to="/admin/greeting-calendar/occurrences/$occurrenceId" params={{ occurrenceId: n.occurrence_id }} className={link}><Id value={n.occurrence_id} /></Link>
            </F>
          </>
        )}
      </Fields>
      {attempts && attempts.length > 0 && (
        <div className="mt-3 border-t border-border/60 pt-2">
          <p className="text-[11px] font-medium text-muted-foreground">{t("attempt_history")}</p>
          <ul className="mt-1 space-y-1 text-xs text-foreground">
            {attempts.map((a) => (
              <li key={a.attempt}>
                #{a.attempt} · {fmt(a.started_at, lang)} → {fmt(a.finished_at, lang) ?? t("na")} · {coded(t, "outcome", a.outcome) ?? t("na")}
                {a.error_kind || a.error ? ` · ${[a.error_kind, a.error].filter(Boolean).join(" · ")}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

export type NotificationFilters = {
  status: CalNotificationFilter | null; user: string | null; event: string | null; occurrence: string | null; from: string | null; to: string | null;
};

export function NotificationList({ t, lang, filters, page, onPage }: { t: Tr; lang: Lang; filters: NotificationFilters; page: number; onPage: (page: number) => void }) {
  const load = useServerFn(listCalendarNotificationsFn);
  const q = useCalQuery(["notifications", filters, page], () => load({ data: { ...filters, page } }));
  return (
    <Loaded q={q} t={t}>
      {(data) => (
        <div className="space-y-3">
          {data.rows.length === 0 ? <p className={`${card} ${hint}`}>{t("empty")}</p>
            : <ul className="space-y-3">{data.rows.map((n) => <NotificationCard key={n.id} n={n} t={t} lang={lang} />)}</ul>}
          <Pager t={t} page={data.page} pageSize={data.pageSize} total={data.total} onPage={onPage} />
        </div>
      )}
    </Loaded>
  );
}
