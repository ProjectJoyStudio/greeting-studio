import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, ChevronLeft, ChevronRight, Loader2 } from "lucide-react";

import { useI18n } from "@/lib/i18n";
import {
  ACTIVITY_SECTION_KEYS,
  FINANCIAL_ACTIVITY_SECTIONS,
  activityPageCount,
  activitySection,
  buildActivityFilters,
  isUuid,
  type ActivityRow,
  type ActivitySection,
} from "@/lib/admin/activity-log";
import { getAdminActivityDetail, listAdminActivityActions, listAdminActivityPage } from "@/lib/admin/activity-log.functions";
import { activityActionName } from "./action-names";
import { activitySectionName, al } from "./i18n";

const FIELD = "rounded-full border border-border/60 bg-background px-4 py-2 text-sm text-foreground outline-hidden focus-visible:ring-2 focus-visible:ring-ring";
const LABEL = "flex min-w-0 flex-col gap-1 text-xs text-muted-foreground";

function useDebounced(value: string, delay = 400): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

const shortId = (id: string) => `${id.slice(0, 8)}…`;

export function ActivityLogPage() {
  const { t, lang } = useI18n();
  const fetchPage = useServerFn(listAdminActivityPage);
  const fetchActions = useServerFn(listAdminActivityActions);

  const [employee, setEmployee] = useState("");
  const [customer, setCustomer] = useState("");
  const [action, setAction] = useState("");
  const [section, setSection] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [paging, setPaging] = useState({ key: "", page: 1 });
  const [detail, setDetail] = useState<ActivityRow | null>(null);

  const employeeQuery = useDebounced(employee);
  const customerQuery = useDebounced(customer);
  const customerInvalid = customer.trim() !== "" && !isUuid(customer);

  const filters = useMemo(
    () => buildActivityFilters({ employee: employeeQuery, customer: customerQuery, action, section, from, to }),
    [employeeQuery, customerQuery, action, section, from, to],
  );
  const filterKey = JSON.stringify(filters);
  const page = paging.key === filterKey ? paging.page : 1;
  const waitingForCustomer = filters.customer !== undefined && !isUuid(filters.customer);

  const log = useQuery({
    queryKey: ["admin-activity-log", filterKey, page],
    queryFn: () => fetchPage({ data: { ...filters, page } }),
    enabled: !waitingForCustomer,
    placeholderData: (previous) => previous,
  });
  const actionTypes = useQuery({
    queryKey: ["admin-activity-log-actions"],
    queryFn: () => fetchActions(),
    staleTime: 5 * 60 * 1000,
  });

  const actionOptions = useMemo(
    () =>
      (actionTypes.data ?? [])
        .map((id) => ({ id, label: activityActionName(lang, id) }))
        .sort((a, b) => a.label.localeCompare(b.label, lang)),
    [actionTypes.data, lang],
  );
  const sectionOptions = useMemo(() => {
    const hideFinancial = log.data?.full === false;
    return ([...ACTIVITY_SECTION_KEYS, "other"] as ActivitySection[])
      .filter((key) => !hideFinancial || !FINANCIAL_ACTIVITY_SECTIONS.includes(key))
      .map((key) => ({ key, label: activitySectionName(lang, key) }));
  }, [lang, log.data?.full]);

  const rows = waitingForCustomer ? [] : (log.data?.rows ?? []);
  const total = waitingForCustomer ? 0 : (log.data?.total ?? 0);
  const pages = activityPageCount(total);
  const hasFilters = employee !== "" || customer !== "" || action !== "" || section !== "" || from !== "" || to !== "";
  const goTo = (next: number) => setPaging({ key: filterKey, page: Math.min(Math.max(1, next), pages) });
  const reset = () => {
    setEmployee("");
    setCustomer("");
    setAction("");
    setSection("");
    setFrom("");
    setTo("");
  };

  const employeeName = (row: ActivityRow): string =>
    row.actor_name || row.actor_email || (row.actor_user_id ? shortId(row.actor_user_id) : al(lang, "system"));

  return (
    <div>
      <h1 className="font-[Fraunces] text-2xl font-semibold text-foreground">{t("al_title")}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{al(lang, "sub")}</p>

      <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className={LABEL}>
          {al(lang, "employee")}
          <input value={employee} onChange={(e) => setEmployee(e.target.value)} placeholder={al(lang, "employee_ph")} maxLength={200} className={FIELD} />
        </label>
        <label className={LABEL}>
          {al(lang, "customer")}
          <input
            value={customer}
            onChange={(e) => setCustomer(e.target.value)}
            placeholder={al(lang, "customer_ph")}
            maxLength={80}
            aria-invalid={customerInvalid}
            className={FIELD}
          />
          {customerInvalid && <span className="text-destructive">{al(lang, "customer_invalid")}</span>}
        </label>
        <label className={LABEL}>
          {al(lang, "action")}
          <select value={action} onChange={(e) => setAction(e.target.value)} className={FIELD}>
            <option value="">{al(lang, "all_actions")}</option>
            {actionOptions.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className={LABEL}>
          {al(lang, "section")}
          <select value={section} onChange={(e) => setSection(e.target.value)} className={FIELD}>
            <option value="">{al(lang, "all_sections")}</option>
            {sectionOptions.map((o) => (
              <option key={o.key} value={o.key}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className={LABEL}>
          {al(lang, "from")}
          <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className={FIELD} />
        </label>
        <label className={LABEL}>
          {al(lang, "to")}
          <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className={FIELD} />
        </label>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm">
        <div className="flex items-center gap-2 text-muted-foreground" aria-live="polite">
          <span>
            {al(lang, "total")} <span className="font-medium text-foreground">{total.toLocaleString(lang)}</span>
          </span>
          {log.isFetching && <Loader2 className="h-4 w-4 animate-spin" aria-label={al(lang, "loading")} />}
        </div>
        {hasFilters && (
          <button type="button" onClick={reset} className="rounded-full border border-border/60 px-4 py-1.5 text-xs text-foreground hover:bg-secondary">
            {al(lang, "reset")}
          </button>
        )}
      </div>

      {log.isError ? (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-destructive/40 bg-destructive/5 p-5 text-sm text-foreground" role="alert">
          <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />
          <span className="min-w-0 flex-1">{al(lang, "error")}</span>
          <button type="button" onClick={() => void log.refetch()} className="rounded-full border border-border/60 px-4 py-1.5 text-xs hover:bg-secondary">
            {al(lang, "retry")}
          </button>
        </div>
      ) : log.isPending && !waitingForCustomer ? (
        <div className="mt-6 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> {al(lang, "loading")}
        </div>
      ) : rows.length === 0 ? (
        <div className="mt-4 rounded-2xl border border-border/60 bg-card/70 p-8 text-center text-sm text-muted-foreground">{al(lang, "empty")}</div>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-2xl border border-border/60 bg-card/70">
          <table className="w-full min-w-[860px] text-left text-xs">
            <thead className="border-b border-border/60 text-muted-foreground">
              <tr>
                <th className="p-3">{al(lang, "when")}</th>
                <th className="p-3">{al(lang, "employee")}</th>
                <th className="p-3">{al(lang, "action")}</th>
                <th className="p-3">{al(lang, "customer")}</th>
                <th className="p-3">{al(lang, "section")}</th>
                <th className="p-3" />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-b border-border/40 last:border-0">
                  <td className="whitespace-nowrap p-3 text-muted-foreground">{new Date(row.created_at).toLocaleString(lang)}</td>
                  <td className="p-3 text-foreground" title={row.actor_user_id ?? undefined}>
                    {employeeName(row)}
                    {row.actor_name && row.actor_email && <div className="text-muted-foreground">{row.actor_email}</div>}
                  </td>
                  <td className="p-3 font-medium text-foreground" title={row.action}>
                    {activityActionName(lang, row.action)}
                  </td>
                  <td className="p-3 text-muted-foreground" title={row.affected_user_id ?? undefined}>
                    {row.affected_user_id ? (row.affected_email ?? shortId(row.affected_user_id)) : "—"}
                  </td>
                  <td className="p-3 text-muted-foreground">{activitySectionName(lang, activitySection(row.action))}</td>
                  <td className="p-3 text-right">
                    <button type="button" onClick={() => setDetail(row)} className="rounded-full border border-border/60 px-3 py-1.5 hover:bg-secondary">
                      {al(lang, "details")}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!log.isError && total > 0 && (
        <nav className="mt-4 flex flex-wrap items-center justify-end gap-2 text-xs text-muted-foreground" aria-label={al(lang, "page")}>
          <button
            type="button"
            onClick={() => goTo(page - 1)}
            disabled={page <= 1}
            className="inline-flex items-center gap-1 rounded-full border border-border/60 px-3 py-1.5 text-foreground hover:bg-secondary disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" /> {al(lang, "prev")}
          </button>
          <span>
            {al(lang, "page")} {Math.min(page, pages)} {al(lang, "of")} {pages}
          </span>
          <button
            type="button"
            onClick={() => goTo(page + 1)}
            disabled={page >= pages}
            className="inline-flex items-center gap-1 rounded-full border border-border/60 px-3 py-1.5 text-foreground hover:bg-secondary disabled:opacity-40"
          >
            {al(lang, "next")} <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </nav>
      )}

      {detail && <ActivityDetailDialog row={detail} employee={employeeName(detail)} onClose={() => setDetail(null)} />}
    </div>
  );
}

/** Previous and new values are requested only when a record is opened. */
function ActivityDetailDialog({ row, employee, onClose }: { row: ActivityRow; employee: string; onClose: () => void }) {
  const { lang } = useI18n();
  const fetchDetail = useServerFn(getAdminActivityDetail);
  const detail = useQuery({
    queryKey: ["admin-activity-log-detail", row.id],
    queryFn: () => fetchDetail({ data: { id: row.id } }),
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-5 backdrop-blur-sm" role="dialog" aria-modal="true">
      <div className="max-h-full w-full max-w-2xl overflow-y-auto rounded-2xl border border-border/60 bg-card p-6 shadow-xl">
        <h3 className="font-[Fraunces] text-lg font-semibold text-foreground">{activityActionName(lang, row.action)}</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          {new Date(row.created_at).toLocaleString(lang)} · {employee} · {activitySectionName(lang, activitySection(row.action))}
        </p>
        <dl className="mt-3 grid gap-x-4 gap-y-1 text-xs text-muted-foreground sm:grid-cols-[auto_minmax(0,1fr)]">
          <dt>{al(lang, "identifier")}</dt>
          <dd className="break-all text-foreground">{row.action}</dd>
          <dt>{al(lang, "object")}</dt>
          <dd className="break-all text-foreground">
            {row.entity_type}
            {row.entity_id ? ` · ${row.entity_id}` : ""}
          </dd>
          {row.actor_user_id && (
            <>
              <dt>{al(lang, "employee")}</dt>
              <dd className="break-all text-foreground">{row.actor_user_id}</dd>
            </>
          )}
          {row.affected_user_id && (
            <>
              <dt>{al(lang, "customer")}</dt>
              <dd className="break-all text-foreground">{row.affected_user_id}</dd>
            </>
          )}
        </dl>

        {detail.isPending ? (
          <div className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> {al(lang, "loading")}
          </div>
        ) : detail.isError ? (
          <div className="mt-4 flex flex-wrap items-center gap-3 text-sm text-foreground" role="alert">
            <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />
            <span className="min-w-0 flex-1">{al(lang, "detail_error")}</span>
            <button type="button" onClick={() => void detail.refetch()} className="rounded-full border border-border/60 px-4 py-1.5 text-xs hover:bg-secondary">
              {al(lang, "retry")}
            </button>
          </div>
        ) : !detail.data ? (
          <p className="mt-4 text-sm text-muted-foreground">{al(lang, "detail_none")}</p>
        ) : (
          <>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="min-w-0">
                <div className="mb-1 text-xs font-medium text-foreground">{al(lang, "before")}</div>
                <pre className="max-h-60 overflow-auto rounded-lg border border-border/60 bg-background p-3 text-[11px] text-muted-foreground">
                  {detail.data.previous_data ?? "—"}
                </pre>
              </div>
              <div className="min-w-0">
                <div className="mb-1 text-xs font-medium text-foreground">{al(lang, "after")}</div>
                <pre className="max-h-60 overflow-auto rounded-lg border border-border/60 bg-background p-3 text-[11px] text-muted-foreground">
                  {detail.data.new_data ?? "—"}
                </pre>
              </div>
            </div>
            {detail.data.redacted && <p className="mt-2 text-xs text-muted-foreground">{al(lang, "redacted")}</p>}
          </>
        )}

        <div className="mt-5 text-right">
          <button type="button" onClick={onClose} className="rounded-full border border-border/60 px-5 py-2.5 text-sm hover:bg-secondary">
            {al(lang, "close")}
          </button>
        </div>
      </div>
    </div>
  );
}
