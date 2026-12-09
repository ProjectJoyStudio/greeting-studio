// "Generator incidents": what staff look at from time to time. It shows the
// stored incident records only — jobs without a final answer, repeated
// refusals, and generators that take no new jobs for now. Every action is
// authorized on the server; the buttons merely reflect the caller's rights.

import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Activity, RefreshCw, ShieldCheck } from "lucide-react";

import { useI18n } from "@/lib/i18n";
import type { Lang } from "@/lib/i18n/types";
import { ALL_FUNCTIONS } from "@/lib/admin/generators/registry";
import { useLocalPlatform } from "@/components/admin/platform-settings/i18n";
import {
  loadIncidentBoard,
  loadIncidentDetail,
  loadIncidentGrants,
  restoreGeneratorAvailability,
  restrictGeneratorAvailability,
  setIncidentGrantState,
  setIncidentState,
} from "@/lib/admin/generator-incidents/incidents.functions";
import {
  INCIDENT_PERMISSIONS,
  STAFF_INCIDENT_STATES,
  isOpenIncident,
  mayIncident,
  mayViewIncidents,
  validReason,
  type IncidentBoard,
  type IncidentDetail,
  type IncidentGrantRow,
  type IncidentPermission,
  type IncidentRow,
  type RestrictionRow,
  type StaffIncidentState,
} from "@/lib/admin/generator-incidents/incidents";
import { gi } from "./i18n";

const POLL_MS = 30_000;
const card = "rounded-2xl border border-border/60 bg-card/80 p-5 shadow-sm";
const button = "h-8 rounded-md border border-border px-2.5 text-xs font-medium text-foreground disabled:opacity-40";
const field = "h-8 rounded-md border border-input bg-background px-2 text-xs";

const STATE_TONE: Record<string, string> = {
  requires_review: "bg-destructive/10 text-destructive",
  investigating: "bg-primary/10 text-primary",
  recovered: "bg-muted text-foreground",
  confirmed_failed: "bg-muted text-foreground",
  resolved: "bg-muted text-muted-foreground",
};

type Pending =
  | { kind: "state"; incidentId: string; state: StaffIncidentState }
  | { kind: "restrict"; incidentId: string; scope: "model" | "provider"; target: string }
  | { kind: "restore"; restrictionId: string };

export function GeneratorIncidentsPage() {
  const { lang } = useI18n();
  const language = lang as Lang;
  const t = useCallback((key: string) => gi(language, key), [language]);
  const platform = useLocalPlatform(language);
  const loadBoard = useServerFn(loadIncidentBoard);
  const loadDetail = useServerFn(loadIncidentDetail);
  const changeState = useServerFn(setIncidentState);
  const restrict = useServerFn(restrictGeneratorAvailability);
  const restore = useServerFn(restoreGeneratorAvailability);

  const [board, setBoard] = useState<IncidentBoard | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stateFilter, setStateFilter] = useState("open");
  const [generatorFilter, setGeneratorFilter] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [detail, setDetail] = useState<IncidentDetail | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [reason, setReason] = useState("");
  const [actionFailed, setActionFailed] = useState(false);

  const reload = useCallback(async () => {
    try {
      const next = await loadBoard();
      setBoard(next);
      setFailed(!next.ok);
    } catch {
      setFailed(true);
    }
  }, [loadBoard]);

  const reloadDetail = useCallback(async (incidentId: string) => {
    try {
      setDetail(await loadDetail({ data: { incidentId } }));
    } catch {
      setDetail({ ok: false, jobs: [], events: [] });
    }
  }, [loadDetail]);

  // The list refreshes by itself while the page is visible, so a late result
  // appears without anyone marking it.
  useEffect(() => {
    void reload();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void reload();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [reload]);

  useEffect(() => {
    if (!openId) return;
    void reloadDetail(openId);
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void reloadDetail(openId);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [openId, reloadDetail]);

  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(language) : "—");
  const functionTitle = (id: string | null) => {
    if (!id) return t("f_all_functions");
    const fn = ALL_FUNCTIONS.find((f) => f.id === id);
    return fn ? `${platform.t(fn.titleKey)} · ${id}` : id;
  };

  const rights = board?.rights;
  const canManage = rights ? mayIncident(rights, "incident_manage") : false;
  const canRestrict = rights ? mayIncident(rights, "incident_restrict") : false;

  const filterOptions = useMemo(() => {
    const options = new Set<string>();
    for (const incident of board?.incidents ?? []) {
      if (incident.generatorKey) options.add(incident.generatorKey);
      if (incident.provider) options.add(`provider:${incident.provider}`);
    }
    return [...options].sort();
  }, [board]);

  const shown = (board?.incidents ?? []).filter((incident) => {
    if (stateFilter === "open" && !isOpenIncident(incident.state)) return false;
    if (stateFilter !== "open" && stateFilter !== "all" && incident.state !== stateFilter) return false;
    if (!generatorFilter) return true;
    return generatorFilter.startsWith("provider:")
      ? incident.provider === generatorFilter.slice(9)
      : incident.generatorKey === generatorFilter;
  });

  function ask(next: Pending) {
    setPending(next);
    setReason("");
    setActionFailed(false);
  }

  async function confirm() {
    if (!pending || !validReason(reason)) return;
    setBusy(true);
    try {
      const result =
        pending.kind === "state"
          ? await changeState({ data: { incidentId: pending.incidentId, state: pending.state, reason } })
          : pending.kind === "restrict"
            ? await restrict({ data: { scope: pending.scope, target: pending.target, reason, incidentId: pending.incidentId } })
            : await restore({ data: { restrictionId: pending.restrictionId, reason } });
      setActionFailed(!result.ok);
      if (result.ok) setPending(null);
    } catch {
      setActionFailed(true);
    } finally {
      // The page always shows what is stored, never what was clicked.
      await reload();
      if (openId) await reloadDetail(openId);
      setBusy(false);
    }
  }

  const reasonForm = (
    <div className="mt-3 grid gap-2 rounded-lg border border-border/50 bg-background p-3 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
      <input
        className={`${field} min-w-0`}
        aria-label={t("a_reason")}
        placeholder={t("a_reason")}
        value={reason}
        maxLength={500}
        disabled={busy}
        onChange={(e) => setReason(e.target.value)}
      />
      <button type="button" className={button} disabled={busy || !validReason(reason)} onClick={() => void confirm()}>
        {t("a_confirm")}
      </button>
      <button type="button" className={button} disabled={busy} onClick={() => setPending(null)}>
        {t("a_cancel")}
      </button>
      {actionFailed && <p role="alert" className="text-xs text-destructive sm:col-span-3">{t("a_failed")}</p>}
    </div>
  );

  const restrictionText = (r: RestrictionRow) =>
    `${t(r.source === "staff" ? "h_staff" : "h_auto")} · ${r.expiresAt ? `${t("h_until")} ${when(r.expiresAt)}` : t("h_manual")}`;

  if (board && !mayViewIncidents(board.rights)) {
    return <p role="alert" className="p-6 text-sm text-muted-foreground">{t("forbidden")}</p>;
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4 lg:p-6">
      <header className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 font-[Fraunces] text-2xl font-semibold text-foreground">
            <Activity className="h-5 w-5 shrink-0" />
            <span className="truncate">{t("title")}</span>
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("hint").replace("{m}", String(board?.reviewMinutes ?? 60))}</p>
          <p className="mt-1 text-xs text-muted-foreground">{t("money_note")}</p>
        </div>
        <button type="button" className={`${button} flex shrink-0 items-center gap-1.5`} onClick={() => void reload()}>
          <RefreshCw className="h-3.5 w-3.5" />
          {t("refresh")}
        </button>
      </header>

      {failed && <p role="alert" className="text-sm text-destructive">{t("unavailable")}</p>}

      {board && (
        <p className="text-xs text-muted-foreground">
          {t(board.autoRestriction ? "auto_on" : "auto_off")} {t("checked")}: {board.checkedAt ? when(board.checkedAt) : t("never")}.
        </p>
      )}

      {board && board.restrictions.length > 0 && (
        <section className={card} aria-label={t("r_title")}>
          <h2 className="text-sm font-semibold text-foreground">{t("r_title")}</h2>
          <p className="mt-1 text-xs text-muted-foreground">{t("r_note")}</p>
          <ul className="mt-3 space-y-2">
            {board.restrictions.map((r) => (
              <li key={r.id} className="rounded-lg border border-border/50 bg-background px-3 py-2">
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-foreground">
                      {r.scope === "provider" ? `${r.target} — ${t("h_provider")}` : r.target}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {restrictionText(r)} · {when(r.restrictedAt)}{r.reason ? ` · ${r.reason}` : ""}
                    </p>
                  </div>
                  {canRestrict && (
                    <button type="button" className={`${button} shrink-0`} disabled={busy} onClick={() => ask({ kind: "restore", restrictionId: r.id })}>
                      {t("a_restore")}
                    </button>
                  )}
                </div>
                {pending?.kind === "restore" && pending.restrictionId === r.id && reasonForm}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          {t("filter_state")}
          <select className={field} value={stateFilter} onChange={(e) => setStateFilter(e.target.value)}>
            <option value="open">{t("filter_open")}</option>
            <option value="all">{t("filter_all")}</option>
            {(["requires_review", "investigating", "recovered", "confirmed_failed", "resolved"] as const).map((s) => (
              <option key={s} value={s}>{t(`st_${s}`)}</option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          {t("filter_generator")}
          <select className={`${field} max-w-56`} value={generatorFilter} onChange={(e) => setGeneratorFilter(e.target.value)}>
            <option value="">{t("filter_all")}</option>
            {filterOptions.map((option) => (
              <option key={option} value={option}>
                {option.startsWith("provider:") ? `${t("f_provider")}: ${option.slice(9)}` : option}
              </option>
            ))}
          </select>
        </label>
      </div>

      {board && board.ok && shown.length === 0 && (
        <p className="text-sm text-muted-foreground">{t(board.incidents.length ? "empty_filter" : "empty")}</p>
      )}

      <ul className="space-y-3">
        {shown.map((incident) => (
          <li key={incident.id} className={card}>
            <IncidentSummary incident={incident} t={t} when={when} functionTitle={functionTitle} restrictionText={restrictionText} />
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" className={button} aria-expanded={openId === incident.id}
                onClick={() => { setDetail(null); setOpenId(openId === incident.id ? null : incident.id); }}>
                {openId === incident.id ? t("a_hide") : t("a_jobs")}
              </button>
              {canManage && (
                <select
                  className={field}
                  aria-label={t("a_state")}
                  value=""
                  disabled={busy}
                  onChange={(e) => {
                    if (e.target.value) ask({ kind: "state", incidentId: incident.id, state: e.target.value as StaffIncidentState });
                  }}
                >
                  <option value="">{t("a_state")}</option>
                  {STAFF_INCIDENT_STATES.filter((s) => s !== incident.state).map((s) => (
                    <option key={s} value={s}>{t(`st_${s}`)}</option>
                  ))}
                </select>
              )}
              {canRestrict && !incident.restriction && incident.generatorKey && (
                <button type="button" className={button} disabled={busy}
                  onClick={() => ask({ kind: "restrict", incidentId: incident.id, scope: "model", target: incident.generatorKey! })}>
                  {t("a_restrict_model")}
                </button>
              )}
              {canRestrict && !incident.restriction && incident.provider && (
                <button type="button" className={button} disabled={busy}
                  onClick={() => ask({ kind: "restrict", incidentId: incident.id, scope: "provider", target: incident.provider! })}>
                  {t("a_restrict_provider")}
                </button>
              )}
            </div>
            {pending && pending.kind !== "restore" && pending.incidentId === incident.id && (
              <div>
                <p className="mt-3 text-xs font-medium text-foreground">
                  {pending.kind === "state"
                    ? `${t("a_state")}: ${t(`st_${pending.state}`)}`
                    : `${t(pending.scope === "model" ? "a_restrict_model" : "a_restrict_provider")}: ${pending.target}`}
                </p>
                {pending.kind === "restrict" && <p className="mt-1 text-[11px] text-muted-foreground">{t("r_note")}</p>}
                {reasonForm}
              </div>
            )}
            {openId === incident.id && <IncidentDetailView detail={detail} t={t} when={when} />}
          </li>
        ))}
      </ul>

      {rights?.superAdmin && <IncidentPermissions t={t} />}
    </div>
  );
}

function IncidentSummary({ incident, t, when, functionTitle, restrictionText }: {
  incident: IncidentRow;
  t: (key: string) => string;
  when: (iso: string | null) => string;
  functionTitle: (id: string | null) => string;
  restrictionText: (r: RestrictionRow) => string;
}) {
  const facts: Array<[string, string]> = [
    [t("f_provider"), incident.provider ?? "—"],
    [t("f_function"), functionTitle(incident.functionId)],
    [t("f_detected"), when(incident.detectedAt)],
    [t("f_last"), incident.lastResponse ? `${incident.lastResponse} · ${when(incident.lastResponseAt)}` : "—"],
    [t("f_health"), incident.restriction ? `${t("h_restricted")} (${restrictionText(incident.restriction)})` : t("h_ok")],
    [t("f_unresolved"), String(incident.unresolved)],
    [t("f_late"), String(incident.deliveredLate)],
    [t("f_failed"), String(incident.failed + incident.closed)],
  ];
  if (incident.resolvedAt) facts.push([t("f_resolved"), when(incident.resolvedAt)]);
  return (
    <div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold text-foreground">
            {incident.generatorKey ?? `${incident.provider ?? "—"} — ${t("h_provider")}`}
          </h3>
          <p className="truncate text-xs text-muted-foreground">
            {t(`kind_${incident.kind}`)}{incident.model ? ` · ${incident.model}` : ""}
          </p>
        </div>
        <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium ${STATE_TONE[incident.state] ?? "bg-muted text-foreground"}`}>
          {t(`st_${incident.state}`)}
        </span>
      </div>
      <dl className="mt-3 grid gap-x-6 gap-y-1.5 text-xs sm:grid-cols-2">
        {facts.map(([name, value]) => (
          <div key={name} className="grid grid-cols-[9rem_minmax(0,1fr)] gap-2">
            <dt className="text-muted-foreground">{name}</dt>
            <dd className="min-w-0 break-words text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function IncidentDetailView({ detail, t, when }: {
  detail: IncidentDetail | null;
  t: (key: string) => string;
  when: (iso: string | null) => string;
}) {
  if (!detail) return null;
  if (!detail.ok) return <p role="alert" className="mt-3 text-xs text-destructive">{t("unavailable")}</p>;
  const flag = (value: boolean | null) => (value === null ? t("unknown") : t(value ? "yes" : "no"));
  const eventName = (action: string) => (action.startsWith("state_") ? `${t("ev_state")}: ${t(`st_${action.slice(6)}`)}` : t(`ev_${action}`));
  return (
    <div className="mt-4 space-y-4 border-t border-border/50 pt-4">
      <section>
        <h4 className="text-xs font-semibold text-foreground">{t("j_title")}</h4>
        {detail.jobs.length === 0 && <p className="mt-1 text-xs text-muted-foreground">{t("j_none")}</p>}
        <ul className="mt-2 space-y-2">
          {detail.jobs.map((job) => (
            <li key={job.jobKey} className="rounded-lg border border-border/50 bg-background px-3 py-2 text-xs">
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
                <p className="min-w-0 break-all font-medium text-foreground">{t("j_job")}: {job.jobKey}</p>
                <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] text-foreground">{t(`js_${job.state}`)}</span>
              </div>
              <dl className="mt-1.5 grid gap-x-6 gap-y-1 text-muted-foreground sm:grid-cols-2">
                <div>{t("j_order")}: <span className="break-all text-foreground">{job.orderRef ?? "—"}</span></div>
                <div>{t("j_external")}: <span className="break-all text-foreground">{job.externalId ?? "—"}</span></div>
                <div>{t("j_submitted")}: <span className="text-foreground">{when(job.submittedAt)}</span></div>
                <div>{t("j_status")}: <span className="text-foreground">{job.sourceStatus ?? "—"} · {when(job.statusAt)}</span></div>
                {job.state === "unresolved" && job.nature && (
                  <div className="sm:col-span-2"><span className="text-foreground">{t(`n_${job.nature}`)}</span></div>
                )}
                <div>{t("j_output")}: <span className="text-foreground">{flag(job.outputStored)}</span></div>
                <div>{t("j_refund")}: <span className="text-foreground">{flag(job.refunded)}</span></div>
                <div>{t("j_review")}: <span className="text-foreground">{flag(job.reviewRequired)}</span></div>
              </dl>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h4 className="text-xs font-semibold text-foreground">{t("e_title")}</h4>
        <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
          {detail.events.map((event, index) => (
            <li key={`${event.at}-${index}`}>
              {when(event.at)} · <span className="text-foreground">{eventName(event.action)}</span> · {t(event.byStaff ? "ev_staff" : "ev_system")}
              {event.byStaff && event.reason ? ` · ${event.reason}` : ""}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

/** Super Admin only: who may act on incidents. Each tick is one audited grant or revoke. */
function IncidentPermissions({ t }: { t: (key: string) => string }) {
  const load = useServerFn(loadIncidentGrants);
  const change = useServerFn(setIncidentGrantState);
  const [rows, setRows] = useState<IncidentGrantRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState<string | null>(null);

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

  useEffect(() => {
    void reload();
  }, [reload]);

  async function toggle(userId: string, permission: IncidentPermission, grant: boolean) {
    setPending(`${userId}:${permission}`);
    let ok = false;
    try {
      ok = (await change({ data: { userId, permission, grant } })).ok;
    } catch {
      ok = false;
    }
    // The ticks always show what is stored, never what was clicked.
    await reload();
    if (!ok) setFailed(true);
    setPending(null);
  }

  return (
    <section className={card}>
      <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
        <ShieldCheck className="h-4 w-4" />
        {t("p_title")}
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">{t("p_hint")}</p>
      {failed && <p role="alert" className="mt-2 text-xs text-destructive">{t("p_unavailable")}</p>}
      {rows && rows.length === 0 && <p className="mt-2 text-xs text-muted-foreground">{t("p_none")}</p>}
      {rows && rows.length > 0 && (
        <ul className="mt-3 space-y-3">
          {rows.map((row) => (
            <li key={row.userId} className="rounded-lg border border-border/50 bg-background px-3 py-2">
              <p className="truncate text-xs font-medium text-foreground">
                {row.email ?? row.userId} · {t(`role_${row.role}`)}
              </p>
              <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1.5">
                {INCIDENT_PERMISSIONS.map((permission) => (
                  <label key={permission} className="flex items-center gap-1.5 text-xs text-foreground">
                    <input
                      type="checkbox"
                      checked={row.permissions.includes(permission)}
                      disabled={pending !== null}
                      onChange={(e) => void toggle(row.userId, permission, e.target.checked)}
                    />
                    {t(`p_${permission}`)}
                  </label>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
