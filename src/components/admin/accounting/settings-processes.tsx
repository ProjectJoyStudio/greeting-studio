// Accounting settings: the automatic processes (Order 35.7.1). The Super Administrator's alone; the server
// refuses everyone else whatever the page shows. A switch here only allows a process to run: whether it
// really runs is shown from the recorded scheduler call, attempt, success and error, never from the switch.
import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";

import { Switch } from "@/components/ui/switch";
import {
  INTERVAL_UNITS, joinInterval, nextRun, schedulerState, splitInterval,
  type AccountingProcess, type IntervalUnit, type ProcessesData,
} from "@/lib/accounting/processes";
import { loadProcessesFn, saveProcessFn } from "@/lib/accounting/processes.functions";
import type { Lang } from "@/lib/i18n/types";

import {
  Badge, IDLE, Loaded, Note, StatusLine, card, heading, hint, primaryButton, useAccountingQuery, useRefreshAccounting, wide,
  type Status, type Tr,
} from "./shared";

const moment = (iso: string | null, lang: Lang, none: string): string => {
  if (!iso) return none;
  try { return new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)); } catch { return iso; }
};
const ERROR_KEYS = new Set(["interrupted", "exception", "check_failed", "unavailable", "failed"]);
const NOTE_KEYS = new Set(["off", "not_configured", "busy"]);

function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 py-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="ml-auto min-w-0 text-right text-xs text-foreground">{children}</dd>
    </div>
  );
}

function ProcessCard({ p, data, t, lang }: { p: AccountingProcess; data: ProcessesData; t: Tr; lang: Lang }) {
  const save = useServerFn(saveProcessFn);
  const refresh = useRefreshAccounting();
  const initial = splitInterval(p.intervalMinutes);
  const [enabled, setEnabled] = useState(p.enabled);
  const [value, setValue] = useState(initial.value);
  const [unit, setUnit] = useState<IntervalUnit>(initial.unit);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);
  const minutes = joinInterval(value, unit);
  const valid = minutes !== undefined && (!enabled || minutes !== null);
  const changed = enabled !== p.enabled || (minutes ?? null) !== p.intervalMinutes;
  async function submit() {
    if (minutes === undefined) return;
    setBusy(true);
    setStatus(IDLE);
    try {
      const result = await save({ data: { key: p.key, enabled, intervalMinutes: minutes, version: p.version } });
      setStatus(result.ok ? { kind: "saved" } : { kind: "error", code: result.code });
      await refresh();
    } catch {
      setStatus({ kind: "error", code: "failed" });
    } finally {
      setBusy(false);
    }
  }
  const next = nextRun(p, data.schedulerLastCallAt, data.now);
  const never = t("ap_never");
  const errorText = p.lastError ? (ERROR_KEYS.has(p.lastError) ? t(`ap_error_${p.lastError}`) : `${t("ap_error_failed")} (${p.lastError})`) : null;
  // An error older than the last success is history, not the present state.
  const errorIsPast = Boolean(p.lastErrorAt && p.lastSuccessAt && p.lastSuccessAt > p.lastErrorAt);
  const labelId = `ap-${p.key}`;
  return (
    <section className={`${card} space-y-3`}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
        <div className="min-w-0">
          <h2 className={heading} id={labelId}>{t(`ap_name_${p.key}`)}</h2>
          <p className={`${hint} mt-0.5`}>{t(`ap_about_${p.key}`)}</p>
        </div>
        <Switch aria-labelledby={labelId} checked={enabled} disabled={busy || p.locked} onCheckedChange={(v) => { setStatus(IDLE); setEnabled(v); }} />
      </div>
      {p.locked ? <Note>{t("ap_locked_note")}</Note> : (
        <div className="flex flex-wrap items-end gap-2">
          <label className="block w-28 text-xs text-muted-foreground">
            <span className="mb-1 block">{t("ap_interval")}</span>
            <input className={wide} inputMode="numeric" maxLength={5} value={value} disabled={busy}
              onChange={(e) => { setStatus(IDLE); setValue(e.target.value.replace(/\D/g, "")); }} />
          </label>
          <label className="block w-36 text-xs text-muted-foreground">
            <span className="mb-1 block">{t("ap_unit")}</span>
            <select className={wide} value={unit} disabled={busy} onChange={(e) => { setStatus(IDLE); setUnit(INTERVAL_UNITS.find((u) => u === e.target.value) ?? "hours"); }}>
              {INTERVAL_UNITS.map((u) => <option key={u} value={u}>{t(`ap_unit_${u}`)}</option>)}
            </select>
          </label>
          <button type="button" className={primaryButton} disabled={busy || !valid || !changed} onClick={() => void submit()}>{t("save")}</button>
          <StatusLine status={status} t={t} />
        </div>
      )}
      {!p.locked && !valid && <p className="text-xs text-destructive">{t("ap_interval_invalid")}</p>}
      {!p.locked && <p className={hint}>{t("ap_interval_note")}</p>}
      {p.key === "control" && p.enabled && (!data.monitoringOn || !data.monitoringStart) && <Note>{t("ap_control_off_note")}</Note>}
      <dl className="border-t border-border/60 pt-2">
        <Line label={t("ap_status")}>
          {p.locked ? <Badge tone="muted">{t("ap_state_locked")}</Badge>
            : p.enabled ? <Badge tone={next.kind === "at" || next.kind === "running" ? "good" : "warn"}>{t(next.kind === "at" || next.kind === "running" ? "ap_state_on" : "ap_state_on_not_running")}</Badge>
            : <Badge tone="muted">{t("ap_state_off")}</Badge>}
        </Line>
        <Line label={t("ap_interval_saved")}>
          {p.intervalMinutes === null ? t("not_set") : (() => { const s = splitInterval(p.intervalMinutes); return `${s.value} ${t(`ap_unit_${s.unit}`)}`; })()}
        </Line>
        <Line label={t("ap_last_attempt")}>
          {moment(p.lastAttemptAt, lang, never)}
          {p.lastAttemptAt && p.lastResult === "skipped" && p.lastNote && ` · ${t(NOTE_KEYS.has(p.lastNote) ? `ap_note_${p.lastNote}` : "ap_note_other")}`}
        </Line>
        <Line label={t("ap_last_success")}>{moment(p.lastSuccessAt, lang, never)}</Line>
        <Line label={t("ap_next")}>{next.kind === "at" ? moment(next.at, lang, never) : t(`ap_next_${next.kind}`)}</Line>
        <Line label={t("ap_last_error")}>
          {errorText ? `${moment(p.lastErrorAt, lang, "—")} · ${errorText}${errorIsPast ? ` · ${t("ap_error_past")}` : ""}` : t("ap_no_error")}
        </Line>
      </dl>
    </section>
  );
}

export function ProcessesTab({ t, lang }: { t: Tr; lang: Lang }) {
  const load = useServerFn(loadProcessesFn);
  const q = useAccountingQuery(["processes"], () => load());
  return (
    <Loaded q={q} t={t}>
      {(data) => {
        const scheduler = schedulerState(data.schedulerLastCallAt, data.now);
        return (
          <div className="space-y-3">
            <Note>{t("ap_intro")}</Note>
            <section className={card}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className={heading}>{t("ap_scheduler")}</h2>
                <Badge tone={scheduler === "calling" ? "good" : "warn"}>{t(`ap_scheduler_${scheduler}`)}</Badge>
              </div>
              <p className={`${hint} mt-1`}>
                {t("ap_scheduler_last")}: {moment(data.schedulerLastCallAt, lang, t("ap_never"))}. {t(`ap_scheduler_${scheduler}_note`)}
              </p>
            </section>
            {data.rows.map((p) => <ProcessCard key={`${p.key}:${p.version}`} p={p} data={data} t={t} lang={lang} />)}
          </div>
        );
      }}
    </Loaded>
  );
}
