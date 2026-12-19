// Administrative Notifications page. It shows the notification records the site itself has
// written (notification_jobs with their delivery log): a filtered, paged list with a detail
// view, and counts over the same records. Nothing is created, sent, edited or deleted here, and
// no example data is shown. The server checks the caller on every read and keeps financial
// details from Editors. Filters and the page number live in the URL.
import { useState } from "react";
import { getRouteApi } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { BarChart3, Bell, Eye, Inbox, LayoutGrid, Mail, Phone, RefreshCw, Search, X } from "lucide-react";

import { useI18n } from "@/lib/i18n";
import {
  NOTIF_CHANNELS, NOTIF_STATUSES, STATUS_TONE, notifRange, readNotifSearch,
  type NotifRow, type NotifSearch, type NotifStats, type NotifStatus,
} from "@/lib/admin/notifications";
import { listAdminNotificationsFn, loadAdminNotificationStatsFn } from "@/lib/admin/notifications.functions";
import { useLocalNotifs, type LocalNotifs } from "./i18n";

const route = getRouteApi("/admin/notifications");

const inputCls =
  "w-full rounded-md border border-border/60 bg-background px-2.5 py-1.5 text-sm outline-none focus:border-primary/60";
const btnBase =
  "inline-flex items-center gap-1.5 rounded-md border border-border/60 bg-background px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-muted/50 disabled:opacity-40 disabled:pointer-events-none";

const CHANNEL_ICON: Record<string, typeof Mail> = { email: Mail, sms: Phone, push: Bell, in_app: Inbox };

function fmtDate(iso: string | null, lang: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(lang, { year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}
/** A stored code with its translation when there is one; otherwise the code itself. */
const coded = (L: LocalNotifs, prefix: string, code: string): string => {
  const key = `${prefix}_${code}`;
  const label = L(key);
  return label === key ? code : label;
};
const tone = (status: string): string =>
  (NOTIF_STATUSES as readonly string[]).includes(status) ? STATUS_TONE[status as NotifStatus] : "border-border/60 bg-muted text-muted-foreground";

function StatusBadge({ L, status }: { L: LocalNotifs; status: string }) {
  return <span className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-medium ${tone(status)}`}>{coded(L, "st", status)}</span>;
}

export function NotificationsPage() {
  const { lang } = useI18n();
  const L = useLocalNotifs(lang);
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const client = useQueryClient();
  const setSearch = (patch: Partial<Record<keyof NotifSearch, string | number | undefined>>) =>
    void navigate({ to: ".", search: (prev) => readNotifSearch({ ...prev, ...patch }), replace: true });

  const range = notifRange(search.from, search.to);
  const page = search.page ?? 1;
  const tab = search.tab === "stats" ? "stats" : "notifications";
  const [query, setQuery] = useState(search.q ?? "");
  const [viewing, setViewing] = useState<NotifRow | null>(null);

  const list = useServerFn(listAdminNotificationsFn);
  const loadStats = useServerFn(loadAdminNotificationStatsFn);
  const rows = useQuery({
    queryKey: ["admin-notifications", "list", search.status ?? null, search.channel ?? null, search.type ?? null, search.q ?? null, range.from, range.to, page],
    queryFn: () => list({ data: {
      status: (NOTIF_STATUSES as readonly string[]).includes(search.status ?? "") ? (search.status as NotifStatus) : null,
      channel: NOTIF_CHANNELS.find((c) => c === search.channel) ?? null,
      type: search.type ?? null, q: search.q ?? null, from: range.from, to: range.to, page,
    } }),
    enabled: tab === "notifications",
  });
  // The counts follow the date range; they also give the list of types for the filter.
  const stats = useQuery({
    queryKey: ["admin-notifications", "stats", range.from, range.to],
    queryFn: () => loadStats({ data: { from: range.from, to: range.to } }),
  });
  const types = stats.data?.ok ? stats.data.data.byType.map((x) => x.type) : [];
  const refresh = () => void client.invalidateQueries({ queryKey: ["admin-notifications"] });

  return (
    <div className="space-y-6">
      <header className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 sm:flex sm:flex-wrap sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="font-[Fraunces] text-2xl font-semibold text-foreground sm:text-3xl">{L("title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{L("subtitle")}</p>
        </div>
        <button type="button" onClick={refresh} className={`${btnBase} shrink-0`}>
          <RefreshCw className="h-4 w-4" /> {L("btn_refresh")}
        </button>
      </header>

      <p className="rounded-md border border-border/60 bg-muted/20 px-3 py-2 text-xs text-muted-foreground">{L("real_notice")}</p>

      <nav className="flex flex-wrap gap-2 border-b border-border/60">
        {(["notifications", "stats"] as const).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={tab === k}
            onClick={() => setSearch({ tab: k === "stats" ? "stats" : undefined, page: undefined })}
            className={
              "inline-flex items-center gap-1.5 rounded-t-md border border-b-0 px-3 py-1.5 text-xs font-medium " +
              (tab === k ? "border-border bg-background text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")
            }
          >
            {k === "notifications" ? <LayoutGrid className="h-4 w-4" /> : <BarChart3 className="h-4 w-4" />}
            {L("tab_" + k)}
          </button>
        ))}
      </nav>

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {tab === "notifications" && (
          <>
            <form
              className="relative sm:col-span-2"
              onSubmit={(e) => { e.preventDefault(); setSearch({ q: query.trim() || undefined, page: undefined }); }}
            >
              <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={L("search_placeholder")} aria-label={L("search_placeholder")} className={inputCls + " pl-8"} maxLength={120} />
            </form>
            <select value={search.status ?? ""} aria-label={L("f_status")} onChange={(e) => setSearch({ status: e.target.value || undefined, page: undefined })} className={inputCls}>
              <option value="">{L("f_status")}: {L("f_all")}</option>
              {NOTIF_STATUSES.map((s) => <option key={s} value={s}>{L("st_" + s)}</option>)}
            </select>
            <select value={search.channel ?? ""} aria-label={L("f_channel")} onChange={(e) => setSearch({ channel: e.target.value || undefined, page: undefined })} className={inputCls}>
              <option value="">{L("f_channel")}: {L("f_all")}</option>
              {NOTIF_CHANNELS.map((c) => <option key={c} value={c}>{L("ch_" + c)}</option>)}
            </select>
            <select value={search.type ?? ""} aria-label={L("f_type")} onChange={(e) => setSearch({ type: e.target.value || undefined, page: undefined })} className={inputCls}>
              <option value="">{L("f_type")}: {L("f_all")}</option>
              {[...new Set([...(search.type ? [search.type] : []), ...types])].map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          </>
        )}
        <label className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">{L("f_from")}</span>
          <input type="date" value={search.from ?? ""} onChange={(e) => setSearch({ from: e.target.value || undefined, page: undefined })} className={inputCls} />
        </label>
        <label className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">{L("f_to")}</span>
          <input type="date" value={search.to ?? ""} onChange={(e) => setSearch({ to: e.target.value || undefined, page: undefined })} className={inputCls} />
        </label>
      </div>

      {tab === "notifications" && (
        rows.isPending ? <Note text={L("loading")} />
          : !rows.data || rows.isError ? <Note text={L("load_failed")} alert />
          : !rows.data.ok ? <Note text={L(rows.data.code === "forbidden" ? "forbidden" : "load_failed")} alert />
          : <List L={L} lang={lang} data={rows.data.data} onView={setViewing} onPage={(next) => setSearch({ page: next > 1 ? next : undefined })} />
      )}

      {tab === "stats" && (
        stats.isPending ? <Note text={L("loading")} />
          : !stats.data || stats.isError ? <Note text={L("load_failed")} alert />
          : !stats.data.ok ? <Note text={L(stats.data.code === "forbidden" ? "forbidden" : "load_failed")} alert />
          : <StatsTab L={L} stats={stats.data.data} />
      )}

      {viewing && <ViewModal L={L} lang={lang} n={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}

function Note({ text, alert }: { text: string; alert?: boolean }) {
  return (
    <p role={alert ? "alert" : "status"} className={`rounded-md border border-border/60 bg-background px-3 py-6 text-center text-sm ${alert ? "text-destructive" : "text-muted-foreground"}`}>
      {text}
    </p>
  );
}

function List({ L, lang, data, onView, onPage }: {
  L: LocalNotifs; lang: string; data: { rows: NotifRow[]; total: number; page: number; pageSize: number };
  onView: (n: NotifRow) => void; onPage: (page: number) => void;
}) {
  const first = data.total === 0 ? 0 : (data.page - 1) * data.pageSize + 1;
  const last = Math.min(data.total, (data.page - 1) * data.pageSize + data.rows.length);
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const recipient = (n: NotifRow) => n.email ?? L("unknown_recipient");
  return (
    <>
      {/* Desktop table */}
      <div className="hidden overflow-x-auto rounded-md border border-border/60 lg:block">
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead className="bg-muted/40 text-xs uppercase text-muted-foreground">
            <tr>
              <th className="px-2 py-2">{L("col_recipient")}</th>
              <th className="px-2 py-2">{L("col_type")}</th>
              <th className="px-2 py-2">{L("col_channel")}</th>
              <th className="px-2 py-2">{L("col_status")}</th>
              <th className="px-2 py-2">{L("col_created")}</th>
              <th className="px-2 py-2">{L("col_sent")}</th>
              <th className="px-2 py-2">{L("col_read")}</th>
              <th className="px-2 py-2 text-right">{L("col_actions")}</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.length === 0 && (
              <tr><td colSpan={8} className="px-3 py-6 text-center text-sm text-muted-foreground">{L("empty")}</td></tr>
            )}
            {data.rows.map((n) => {
              const Ch = CHANNEL_ICON[n.channel] ?? Bell;
              return (
                <tr key={n.id} className="border-t border-border/40 hover:bg-muted/20">
                  <td className="max-w-[16rem] truncate px-2 py-2 text-xs">{recipient(n)}</td>
                  <td className="px-2 py-2 font-mono text-xs">{n.type}</td>
                  <td className="px-2 py-2 text-xs"><span className="inline-flex items-center gap-1"><Ch className="h-3.5 w-3.5" />{coded(L, "ch", n.channel)}</span></td>
                  <td className="px-2 py-2"><StatusBadge L={L} status={n.status} /></td>
                  <td className="px-2 py-2 text-xs">{fmtDate(n.createdAt, lang)}</td>
                  <td className="px-2 py-2 text-xs">{fmtDate(n.sentAt, lang)}</td>
                  <td className="px-2 py-2 text-xs">{fmtDate(n.readAt, lang)}</td>
                  <td className="px-2 py-2 text-right">
                    <button type="button" onClick={() => onView(n)} className={btnBase} aria-label={`${L("act_view")}: ${n.type}`}><Eye className="h-3.5 w-3.5" /> {L("act_view")}</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Mobile / tablet cards */}
      <div className="grid gap-2 lg:hidden">
        {data.rows.length === 0 && <div className="rounded-md border border-border/60 bg-background px-3 py-6 text-center text-sm text-muted-foreground">{L("empty")}</div>}
        {data.rows.map((n) => {
          const Ch = CHANNEL_ICON[n.channel] ?? Bell;
          return (
            <div key={n.id} className="rounded-md border border-border/60 bg-background p-3 text-sm">
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
                <div className="min-w-0">
                  <div className="truncate font-medium">{recipient(n)}</div>
                  <div className="truncate font-mono text-xs text-muted-foreground">{n.type}</div>
                </div>
                <StatusBadge L={L} status={n.status} />
              </div>
              <div className="mt-2 grid grid-cols-2 gap-1 text-xs">
                <div className="text-muted-foreground">{L("col_channel")}:</div><div className="inline-flex items-center gap-1"><Ch className="h-3.5 w-3.5" />{coded(L, "ch", n.channel)}</div>
                <div className="text-muted-foreground">{L("col_created")}:</div><div>{fmtDate(n.createdAt, lang)}</div>
                <div className="text-muted-foreground">{L("col_sent")}:</div><div>{fmtDate(n.sentAt, lang)}</div>
                <div className="text-muted-foreground">{L("col_read")}:</div><div>{fmtDate(n.readAt, lang)}</div>
              </div>
              <div className="mt-2">
                <button type="button" onClick={() => onView(n)} className={btnBase}><Eye className="h-3.5 w-3.5" /> {L("act_view")}</button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>{L("page_of", { from: first, to: last, total: data.total })}</span>
        <div className="flex items-center gap-2">
          <button type="button" className={btnBase} disabled={data.page <= 1} onClick={() => onPage(data.page - 1)}>{L("page_prev")}</button>
          <span>{data.page} / {pages}</span>
          <button type="button" className={btnBase} disabled={data.page >= pages} onClick={() => onPage(data.page + 1)}>{L("page_next")}</button>
        </div>
      </div>
    </>
  );
}

function StatsTab({ L, stats }: { L: LocalNotifs; stats: NotifStats }) {
  const tile = "rounded-md border border-border/60 bg-background p-3";
  const Counts = ({ title, rows }: { title: string; rows: Array<[string, number]> }) => (
    <section className={tile}>
      <h2 className="text-sm font-semibold text-foreground">{title}</h2>
      {rows.length === 0 ? <p className="mt-2 text-xs text-muted-foreground">{L("none")}</p> : (
        <dl className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-xs">
          {rows.map(([label, count]) => (
            <div key={label} className="contents">
              <dt className="truncate text-muted-foreground">{label}</dt><dd className="text-right tabular-nums text-foreground">{count}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        {([["stat_total", stats.total], ["stat_read", stats.read], ["stat_unread", stats.unreadInApp]] as const).map(([key, value]) => (
          <div key={key} className={tile}>
            <div className="text-xs text-muted-foreground">{L(key)}</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums text-foreground">{value}</div>
          </div>
        ))}
      </div>
      <div className="grid gap-3 lg:grid-cols-3">
        <Counts title={L("stat_by_status")} rows={Object.entries(stats.byStatus).sort((a, b) => b[1] - a[1]).map(([k, v]) => [coded(L, "st", k), v])} />
        <Counts title={L("stat_by_channel")} rows={Object.entries(stats.byChannel).sort((a, b) => b[1] - a[1]).map(([k, v]) => [coded(L, "ch", k), v])} />
        <Counts title={L("stat_by_type")} rows={stats.byType.map((x) => [x.type, x.count])} />
      </div>
    </div>
  );
}

function ViewModal({ L, lang, n, onClose }: { L: LocalNotifs; lang: string; n: NotifRow; onClose: () => void }) {
  const row = "grid grid-cols-[9rem_minmax(0,1fr)] gap-2 border-b border-border/40 py-1.5 text-sm";
  const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
    <div className={row}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="min-w-0 break-words text-foreground">{children}</dd></div>
  );
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-background/80 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={n.type}>
      <div className="w-full max-w-2xl rounded-lg border border-border bg-background p-4 shadow-xl">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
          <h2 className="truncate font-mono text-sm font-semibold text-foreground">{n.type}</h2>
          <button type="button" onClick={onClose} className={btnBase} aria-label={L("close")}><X className="h-4 w-4" /></button>
        </div>
        <dl className="mt-3">
          <Field label={L("col_recipient")}>{n.email ?? L("unknown_recipient")}</Field>
          <Field label={L("fld_user")}><span className="font-mono text-xs">{n.userId}</span></Field>
          <Field label={L("fld_id")}><span className="font-mono text-xs">{n.id}</span></Field>
          <Field label={L("col_channel")}>{coded(L, "ch", n.channel)}</Field>
          <Field label={L("col_status")}><StatusBadge L={L} status={n.status} /></Field>
          <Field label={L("col_created")}>{fmtDate(n.createdAt, lang)}</Field>
          <Field label={L("col_scheduled")}>{fmtDate(n.scheduledFor, lang)}</Field>
          <Field label={L("col_sent")}>{fmtDate(n.sentAt, lang)}</Field>
          <Field label={L("col_read")}>{fmtDate(n.readAt, lang)}</Field>
          <Field label={L("fld_attempts")}>{n.attempts}</Field>
          <Field label={L("fld_last_error")}>{n.lastError ?? L("none")}</Field>
        </dl>
        <h3 className="mt-3 text-xs font-semibold text-foreground">{L("fld_payload")}</h3>
        {n.payloadHidden ? <p className="mt-1 text-xs text-muted-foreground">{L("payload_hidden")}</p>
          : n.payload ? <pre className="mt-1 max-h-64 overflow-auto rounded-md border border-border/60 bg-muted/30 p-2 text-xs text-foreground">{n.payload}</pre>
          : <p className="mt-1 text-xs text-muted-foreground">{L("none")}</p>}
      </div>
    </div>
  );
}
