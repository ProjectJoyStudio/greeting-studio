// Accounting: Financial Control (Order 35.6). One compact page: the status, the checks, the open warnings,
// the provider warnings read from Provider Finance, the history of resolved problems and the settings.
// Everything shown comes from the server, already limited to the sections the person may open. Marking a
// warning as seen is a note only: a warning leaves the list when a check finds the problem gone.
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import {
  CONTROL_RULES, controlStatus, ruleOn,
  type ControlData, type ControlPatch, type ControlRule, type ControlSearch, type ControlSettings, type ControlSettingsInput,
  type ControlTab, type ControlWarning, type Detail, type RuleLine,
} from "@/lib/accounting/control";
import { acknowledgeControlWarningFn, loadControlFn, runControlFn, saveControlSettingsFn } from "@/lib/accounting/control.functions";
import type { Lang } from "@/lib/i18n/types";

import { LEVEL_TONE } from "./control-indicator";
import {
  Badge, Field, IDLE, Loaded, Note, Shell, StatusLine, card, chip, heading, hint, plainButton, primaryButton, useAc, useAccountingQuery,
  useRefreshAccounting, wide, type Status, type Tr,
} from "./shared";

type PageProps = { search: ControlSearch; setSearch: (patch: ControlPatch) => void };

const moment = (iso: string | null, lang: Lang): string => {
  if (!iso) return "—";
  try { return new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)); } catch { return iso; }
};
const monthName = (month: string, lang: Lang): string => {
  try { return new Intl.DateTimeFormat(lang, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}T00:00:00Z`)); } catch { return month; }
};
/** Puts the recorded values into a sentence. A value that is not recorded shows as a dash, never as zero. */
const fill = (template: string, values: Record<string, string | number | null | undefined>): string =>
  template.replace(/\{(\w+)\}/g, (_, key: string) => { const v = values[key]; return v === null || v === undefined || v === "" ? "—" : String(v); });

function warningText(w: Pick<ControlWarning, "rule" | "detail">, t: Tr, lang: Lang): string {
  const d: Detail = w.detail;
  const part = typeof d["part"] === "string" ? d["part"] : "";
  const month = typeof d["month"] === "string" ? monthName(d["month"], lang) : null;
  const values = { ...d, month, part: part ? t(`fc_part_${part}`) : null };
  if (w.rule === "unpaid") {
    if (part === "overdue_expenses" || part === "overdue_statement") return fill(t(`fc_w_unpaid_${part}`), values);
    return fill(t(part === "statement" ? "fc_w_unpaid_statement" : "fc_w_unpaid_expenses"), values);
  }
  // The balance comparison shares the rule with the statement comparison; an estimate has its own sentence.
  if (w.rule === "reconciliation" && (part === "balance" || part === "balance_estimated")) return fill(t(`fc_w_reconciliation_${part}`), values);
  if (w.rule === "charity" || w.rule === "processing") return fill(t(`fc_w_${w.rule}_${part}`), values);
  if (w.rule === "totals") return fill(t(part.startsWith("records_") ? "fc_w_totals_records" : `fc_w_totals_${part}`), { ...values, part: t(`fc_part_${part.replace("records_", "")}`) });
  if (w.rule === "increase") return fill(t("fc_w_increase"), { ...values, category: d["category"] ?? t("fc_unassigned"), basis: t(`fc_basis_${String(d["basis"] ?? "recorded")}`) });
  return fill(t(`fc_w_${w.rule}`), values);
}

/** The existing Accounting page where the problem can be looked at. */
function WarningLink({ w, t }: { w: ControlWarning; t: Tr }) {
  const cls = "text-xs text-primary underline-offset-2 hover:underline";
  const d = w.detail;
  const str = (key: string): string | undefined => (typeof d[key] === "string" ? (d[key] as string) : undefined);
  const part = str("part");
  if (w.rule === "statements" || w.rule === "reconciliation") {
    const account = str("accountId");
    const month = str("month");
    return <Link to="/admin/accounting/expenses" search={{ ...(account ? { account } : {}), ...(month ? { month } : {}) }} className={cls}>{t("fc_open")}</Link>;
  }
  if (w.rule === "increase") {
    const from = str("from");
    const to = str("to");
    return <Link to="/admin/accounting/expenses" search={from && to ? { period: "custom", from, to, by: "category" } : {}} className={cls}>{t("fc_open")}</Link>;
  }
  if (w.rule === "unpaid") {
    const account = str("accountId");
    const month = str("month");
    return <Link to="/admin/accounting/expenses" search={{ ...(account ? { account } : {}), ...(month ? { month } : {}) }} className={cls}>{t("fc_open")}</Link>;
  }
  if (w.rule === "documents") return <Link to="/admin/accounting/documents" search={{}} className={cls}>{t("fc_open")}</Link>;
  if (w.rule === "charity" || part === "charity" || part === "records_charity") return <Link to="/admin/accounting/charity" search={{}} className={cls}>{t("fc_open")}</Link>;
  if (w.rule === "processing" || part === "income" || part === "records_income") return <Link to="/admin/accounting/income" search={{}} className={cls}>{t("fc_open")}</Link>;
  if (w.rule === "conversions" || part === "records_expenses") return <Link to="/admin/accounting/expenses" search={{}} className={cls}>{t("fc_open")}</Link>;
  return <Link to="/admin/accounting/overview" search={{}} className={cls}>{t("fc_open")}</Link>;
}

const levelBadge = (level: "yellow" | "red", t: Tr): ReactNode => <Badge tone={level === "red" ? "bad" : "warn"}>{t(`fc_level_${level}`)}</Badge>;

function StatusCard({ data, t, lang, onChanged }: { data: ControlData; t: Tr; lang: Lang; onChanged: () => void }) {
  const run = useServerFn(runControlFn);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const check = useMutation({
    mutationFn: () => run(),
    onSuccess: (result) => {
      if (result.ok) setMessage({ ok: true, text: fill(t("fc_run_done"), { opened: result.opened, changed: result.changed, resolved: result.resolved }) });
      else { const key = `fc_run_${result.code}`; const text = t(key); setMessage({ ok: false, text: text === key ? t("fc_run_check_failed") : text }); }
      onChanged();
    },
    onError: () => setMessage({ ok: false, text: t("fc_run_check_failed") }),
  });
  const status = controlStatus(data);
  const tone = LEVEL_TONE[status.level];
  return (
    <section className={card} aria-label={t("fc_status")}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
        <div className="min-w-0">
          <p className={`flex items-center gap-2 text-base font-semibold ${tone.text}`}>
            <span className={`h-3 w-3 shrink-0 rounded-full ${tone.dot}`} aria-hidden="true" />
            <span className="min-w-0">{t(`fc_status_${status.level}`)}</span>
          </p>
          <p className={`${hint} mt-1`}>{t(`fc_status_${status.level}_text`)}</p>
          {status.reasons.length > 0 && (
            <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-foreground">
              {status.reasons.map((r) => <li key={r}>{t(`fc_reason_${r}`)}</li>)}
            </ul>
          )}
        </div>
        <button type="button" className={plainButton} disabled={check.isPending || data.state.running || !data.settings.enabled} onClick={() => { setMessage(null); check.mutate(); }}>
          {check.isPending || data.state.running ? t("fc_checking") : t("fc_check_now")}
        </button>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="min-w-0"><dt className={hint}>{t("fc_level_red")}</dt><dd className="text-sm font-medium text-foreground">{data.red}</dd></div>
        <div className="min-w-0"><dt className={hint}>{t("fc_level_yellow")}</dt><dd className="text-sm font-medium text-foreground">{data.yellow}</dd></div>
        <div className="min-w-0"><dt className={hint}>{t("fc_last_check")}</dt><dd className="text-sm font-medium text-foreground">{data.state.lastSuccessAt ? moment(data.state.lastSuccessAt, lang) : t("fc_never")}</dd></div>
        <div className="min-w-0"><dt className={hint}>{t("fc_last_attempt")}</dt><dd className="text-sm font-medium text-foreground">{data.state.lastAttemptAt ? moment(data.state.lastAttemptAt, lang) : t("fc_never")}</dd></div>
      </dl>
      {message && <p role={message.ok ? "status" : "alert"} className={`mt-2 text-xs ${message.ok ? "text-primary" : "text-destructive"}`}>{message.text}</p>}
      <p className={`${hint} mt-2`}>{t("fc_no_schedule")}</p>
    </section>
  );
}

function ruleNote(line: RuleLine, t: Tr): string | null {
  const d = line.detail;
  const notes: string[] = [];
  if (line.rule === "unpaid") notes.push(t("fc_note_deadlines"));
  if (typeof d["unconfigured"] === "number" && d["unconfigured"] > 0) notes.push(fill(t("fc_note_unconfigured"), { count: d["unconfigured"] }));
  if (typeof d["notApplicable"] === "number" && d["notApplicable"] > 0) notes.push(fill(t("fc_note_not_applicable"), { count: d["notApplicable"] }));
  if (d["statements"] === "not_configured") notes.push(t("fc_note_statements_off"));
  if (d["balances"] === "not_configured") notes.push(t("fc_note_balances"));
  if (typeof d["balancesCompared"] === "number") notes.push(fill(t("fc_note_balances_done"), {
    compared: d["balancesCompared"], noReading: d["balancesNoReading"] ?? 0, outdated: d["balancesOutdated"] ?? 0, insufficient: d["balancesInsufficient"] ?? 0,
  }));
  if (d["balanceTotals"] === "incomplete") notes.push(t("fc_note_balance_totals"));
  if (typeof d["notComparable"] === "number" && d["notComparable"] > 0) notes.push(fill(t("fc_note_not_comparable"), { count: d["notComparable"] }));
  if (typeof d["disabled"] === "number" && d["disabled"] > 0) notes.push(fill(t("fc_note_disabled"), { count: d["disabled"] }));
  if (d["freshness"] === "not_configured" || d["delays"] === "not_configured") notes.push(t("fc_note_freshness"));
  if (line.rule === "provider_warnings") notes.push(t("fc_provider_note"));
  return notes.length > 0 ? notes.join(" ") : null;
}
function Rules({ data, t, lang }: { data: ControlData; t: Tr; lang: Lang }) {
  const tone = (state: RuleLine["state"]): "good" | "bad" | "warn" | "muted" => (state === "ok" ? "good" : state === "problems" ? "warn" : "muted");
  return (
    <section className={card} aria-label={t("fc_rules")}>
      <h2 className={heading}>{t("fc_rules")}</h2>
      <ul className="mt-2 divide-y divide-border/60">
        {data.rules.map((line) => {
          const note = ruleNote(line, t);
          return (
            <li key={line.rule} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 py-2">
              <span className="min-w-0">
                <span className="block text-sm text-foreground">{t(`fc_rule_${line.rule}`)}</span>
                {note && <span className={`${hint} block`}>{note}</span>}
                {line.completedAt && line.rule !== "provider_warnings" && <span className={`${hint} block`}>{t("fc_checked")}: {moment(line.completedAt, lang)}</span>}
              </span>
              <Badge tone={tone(line.state)}>{t(`fc_state_${line.state}`)}</Badge>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ProviderBlock({ data, t, lang }: { data: ControlData; t: Tr; lang: Lang }) {
  const p = data.provider;
  if (!p || p.red + p.yellow === 0) return null;
  return (
    <section className={card} aria-label={t("fc_provider_title")}>
      <h2 className={heading}>{t("fc_provider_title")} ({p.red + p.yellow})</h2>
      <p className={`${hint} mt-1`}>{t("fc_provider_note")}</p>
      <ul className="mt-2 divide-y divide-border/60">
        {p.rows.map((w) => (
          <li key={w.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 py-2">
            <span className="min-w-0">
              <span className="block break-words text-sm text-foreground">{w.account} — {t(`fc_pk_${w.kind}`)}</span>
              <span className={`${hint} block`}>{t("fc_opened")}: {moment(w.openedAt, lang)}</span>
              <Link to="/admin/accounting/expenses" search={{ account: w.accountId }} className="text-xs text-primary underline-offset-2 hover:underline">{t("fc_open")}</Link>
            </span>
            {levelBadge(w.level === "urgent" || w.level === "critical" ? "red" : "yellow", t)}
          </li>
        ))}
      </ul>
      {p.red + p.yellow > p.rows.length && <p className={`${hint} mt-2`}>{fill(t("fc_provider_more"), { count: p.red + p.yellow - p.rows.length })}</p>}
    </section>
  );
}

function WarningList({ data, search, setSearch, t, lang, onChanged }: PageProps & { data: ControlData; t: Tr; lang: Lang; onChanged: () => void }) {
  const acknowledge = useServerFn(acknowledgeControlWarningFn);
  const seen = useMutation({ mutationFn: (warningId: string) => acknowledge({ data: { warningId } }), onSuccess: onChanged });
  const history = data.view === "history";
  const page = Math.floor(data.offset / data.limit) + 1;
  const pages = Math.max(1, Math.ceil(data.total / data.limit));
  const select = "h-8 min-w-0 rounded-md border border-border/60 bg-background px-2 text-xs text-foreground";
  return (
    <section className={card}>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label={t("fc_all_levels")} className={select} value={search.level ?? ""} onChange={(e) => setSearch({ level: e.target.value === "red" || e.target.value === "yellow" ? e.target.value : null, page: null })}>
          <option value="">{t("fc_all_levels")}</option>
          <option value="red">{t("fc_level_red")}</option>
          <option value="yellow">{t("fc_level_yellow")}</option>
        </select>
        <select aria-label={t("fc_all_rules")} className={select} value={search.rule ?? ""} onChange={(e) => setSearch({ rule: (CONTROL_RULES.find((r) => r === e.target.value) ?? null) as ControlRule | null, page: null })}>
          <option value="">{t("fc_all_rules")}</option>
          {data.rules.filter((r) => r.rule !== "provider_warnings").map((r) => <option key={r.rule} value={r.rule}>{t(`fc_rule_${r.rule}`)}</option>)}
        </select>
        <span className={`${hint} ml-auto`}>{data.total}</span>
      </div>
      {!history && <p className={`${hint} mt-2`}>{t("fc_seen_note")}</p>}
      {data.rows.length === 0 ? <p className={`${hint} mt-3`}>{t(history ? "fc_none_history" : "fc_none_active")}</p> : (
        <ul className="mt-2 divide-y divide-border/60">
          {data.rows.map((w) => (
            <li key={w.id} className="py-3">
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
                <p className="min-w-0 break-words text-sm text-foreground">{warningText(w, t, lang)}</p>
                {levelBadge(w.level, t)}
              </div>
              <p className={`${hint} mt-1`}>
                {t(`fc_rule_${w.rule}`)} · {t("fc_opened")}: {moment(w.openedAt, lang)}
                {w.resolvedAt && <> · {t(w.resolution === "rule_off" ? "fc_closed_rule_off" : w.rule === "increase" ? "fc_no_longer_current" : "fc_resolved")}: {moment(w.resolvedAt, lang)}</>}
                {!w.resolvedAt && w.acknowledgedAt && <> · {t("fc_seen_at")}: {moment(w.acknowledgedAt, lang)}</>}
              </p>
              {w.events.length > 1 && (
                <p className={`${hint} mt-0.5 break-words`}>
                  {w.events.map((e) => `${t(`fc_ev_${e.event}`)}${e.event === "level_changed" ? ` → ${t(`fc_level_${e.level}`)}` : ""} (${moment(e.at, lang)})`).join(" · ")}
                </p>
              )}
              <div className="mt-1 flex flex-wrap items-center gap-3">
                <WarningLink w={w} t={t} />
                {!history && !w.acknowledgedAt && (
                  <button type="button" className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline" disabled={seen.isPending} onClick={() => seen.mutate(w.id)}>
                    {t("fc_seen")}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {pages > 1 && (
        <div className="mt-3 flex items-center justify-between gap-2">
          <button type="button" className={plainButton} disabled={page <= 1} onClick={() => setSearch({ page: page - 1 <= 1 ? null : page - 1 })}>{t("fc_prev")}</button>
          <span className={hint}>{page} / {pages}</span>
          <button type="button" className={plainButton} disabled={page >= pages} onClick={() => setSearch({ page: page + 1 })}>{t("fc_next")}</button>
        </div>
      )}
    </section>
  );
}

// ---- Settings ----
type NumberKey = "intervalMinutes" | "statementYellowDays" | "statementRedDays" | "statementReminderDays" | "freshnessYellowHours" | "freshnessRedHours";
type DecimalKey = "increaseYellowPercent" | "increaseRedPercent" | "increaseMinAmount" | "reconcileYellowPercent" | "reconcileRedPercent"
  | "balanceYellowPercent" | "balanceRedPercent" | "balanceMinAmount";
const NUMBER_KEYS: NumberKey[] = ["intervalMinutes", "statementYellowDays", "statementRedDays", "statementReminderDays", "freshnessYellowHours", "freshnessRedHours"];
const DECIMAL_KEYS: DecimalKey[] = [
  "increaseYellowPercent", "increaseRedPercent", "increaseMinAmount", "reconcileYellowPercent", "reconcileRedPercent",
  "balanceYellowPercent", "balanceRedPercent", "balanceMinAmount",
];
type Draft = { enabled: boolean; rules: Record<ControlRule, boolean>; startDate: string } & Record<NumberKey | DecimalKey, string>;
function draftOf(s: ControlSettings): Draft {
  const rules = Object.fromEntries(CONTROL_RULES.map((r) => [r, ruleOn(s, r)])) as Record<ControlRule, boolean>;
  const texts = Object.fromEntries([...NUMBER_KEYS, ...DECIMAL_KEYS].map((k) => [k, s[k] === null ? "" : String(s[k])])) as Record<NumberKey | DecimalKey, string>;
  return { enabled: s.enabled, rules, startDate: s.startDate ?? "", ...texts };
}
/** An empty field is "not set", never zero. Null = a field holds something that is not a number. */
function inputOf(d: Draft, version: number): ControlSettingsInput | null {
  const numbers = {} as Record<NumberKey, number | null>;
  for (const k of NUMBER_KEYS) {
    const v = d[k].trim();
    if (v === "") { numbers[k] = null; continue; }
    if (!/^\d{1,5}$/.test(v)) return null;
    numbers[k] = Number(v);
  }
  const decimals = {} as Record<DecimalKey, string | null>;
  for (const k of DECIMAL_KEYS) {
    const v = d[k].trim().replace(",", ".");
    if (v === "") { decimals[k] = null; continue; }
    if (!/^\d{1,12}(\.\d{1,2})?$/.test(v)) return null;
    decimals[k] = v;
  }
  return { enabled: d.enabled, rules: d.rules, startDate: d.startDate || null, ...numbers, ...decimals, version };
}

function SettingsForm({ data, t, onChanged }: { data: ControlData; t: Tr; onChanged: () => void }) {
  const save = useServerFn(saveControlSettingsFn);
  const [draft, setDraft] = useState<Draft>(() => draftOf(data.settings));
  const [status, setStatus] = useState<Status>(IDLE);
  // The stored values replace the form whenever they change on the server.
  useEffect(() => { setDraft(draftOf(data.settings)); }, [data.settings.version]); // eslint-disable-line react-hooks/exhaustive-deps
  const submit = useMutation({
    mutationFn: (value: ControlSettingsInput) => save({ data: value }),
    onSuccess: (result) => { setStatus(result.ok ? { kind: "saved" } : { kind: "error", code: result.code }); onChanged(); },
    onError: () => setStatus({ kind: "error", code: "failed" }),
  });
  const locked = !data.canManage;
  const box = (key: NumberKey | DecimalKey, label: string, note?: string) => (
    <Field label={t(label)} note={note ? t(note) : undefined}>
      <input className={wide} inputMode="decimal" disabled={locked} value={draft[key]} placeholder={t("fc_set_not_set")}
        onChange={(e) => { setStatus(IDLE); setDraft({ ...draft, [key]: e.target.value }); }} />
    </Field>
  );
  return (
    <form className={`${card} space-y-4`} onSubmit={(e) => {
      e.preventDefault();
      const value = inputOf(draft, data.settings.version);
      if (!value) { setStatus({ kind: "error", code: "invalid" }); return; }
      submit.mutate(value);
    }}>
      {locked && <p className={hint}>{t("fc_set_view_only")}</p>}
      <label className="flex items-start gap-2 text-sm text-foreground">
        <input type="checkbox" className="mt-0.5" disabled={locked} checked={draft.enabled} onChange={(e) => { setStatus(IDLE); setDraft({ ...draft, enabled: e.target.checked }); }} />
        <span className="min-w-0"><span className="block font-medium">{t("fc_set_enabled")}</span><span className={`${hint} block`}>{t("fc_set_enabled_note")}</span></span>
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("fc_set_start")} note={t("fc_set_start_note")}>
          <input type="date" className={wide} disabled={locked} value={draft.startDate} onChange={(e) => { setStatus(IDLE); setDraft({ ...draft, startDate: e.target.value }); }} />
        </Field>
        {box("intervalMinutes", "fc_set_interval", "fc_set_interval_note")}
      </div>
      <fieldset>
        <legend className={heading}>{t("fc_set_rules")}</legend>
        <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
          {CONTROL_RULES.map((rule) => (
            <label key={rule} className="flex items-start gap-2 text-sm text-foreground">
              <input type="checkbox" className="mt-0.5" disabled={locked} checked={draft.rules[rule]}
                onChange={(e) => { setStatus(IDLE); setDraft({ ...draft, rules: { ...draft.rules, [rule]: e.target.checked } }); }} />
              <span className="min-w-0">{t(`fc_rule_${rule}`)}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className={heading}>{t("fc_set_thresholds")}</legend>
        <p className={`${hint} mt-1`}>{t("fc_set_empty_note")}</p>
        <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {box("statementYellowDays", "fc_set_statement_yellow")}
          {box("statementRedDays", "fc_set_statement_red")}
          {box("statementReminderDays", "fc_set_statement_reminder")}
          {box("increaseYellowPercent", "fc_set_increase_yellow")}
          {box("increaseRedPercent", "fc_set_increase_red")}
          {box("increaseMinAmount", "fc_set_increase_min", "fc_set_increase_min_note")}
          {box("freshnessYellowHours", "fc_set_fresh_yellow")}
          {box("freshnessRedHours", "fc_set_fresh_red")}
          <span className="hidden lg:block" />
          {box("reconcileYellowPercent", "fc_set_rec_yellow")}
          {box("reconcileRedPercent", "fc_set_rec_red")}
          <span className="hidden lg:block" />
          {box("balanceYellowPercent", "fc_set_bal_yellow")}
          {box("balanceRedPercent", "fc_set_bal_red")}
          {box("balanceMinAmount", "fc_set_bal_min", "fc_set_bal_min_note")}
        </div>
      </fieldset>
      {!locked && (
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" className={primaryButton} disabled={submit.isPending}>{t("fc_set_save")}</button>
          <StatusLine status={status} t={t} />
        </div>
      )}
    </form>
  );
}

export function ControlPage({ search, setSearch }: PageProps) {
  const { t, lang } = useAc();
  const tab: ControlTab = search.tab ?? "active";
  const view = tab === "history" ? "history" : tab === "settings" ? "summary" : "active";
  const page = tab === "settings" ? 1 : search.page ?? 1;
  const level = tab === "settings" ? null : search.level ?? null;
  const rule = tab === "settings" ? null : search.rule ?? null;
  const load = useServerFn(loadControlFn);
  const q = useAccountingQuery(["control", view, level, rule, page], () => load({ data: { view, level, rule, page } }));
  const refresh = useRefreshAccounting();
  const onChanged = () => void refresh();
  const tabs: ControlTab[] = ["active", "history", "settings"];
  return (
    <Shell t={t} title={t("fc_title")} intro={t("fc_intro")}>
      <Loaded q={q} t={t}>
        {(data) => (
          <>
            <StatusCard data={data} t={t} lang={lang} onChanged={onChanged} />
            <div role="tablist" aria-label={t("fc_title")} className="flex flex-wrap gap-1.5">
              {tabs.map((k) => (
                <button key={k} type="button" role="tab" aria-selected={tab === k} className={chip(tab === k)}
                  onClick={() => setSearch({ tab: k === "active" ? null : k, page: null, level: null, rule: null })}>{t(`fc_tab_${k}`)}</button>
              ))}
            </div>
            {tab === "settings" ? <SettingsForm data={data} t={t} onChanged={onChanged} /> : (
              <>
                {tab === "active" && <ProviderBlock data={data} t={t} lang={lang} />}
                <WarningList data={data} search={search} setSearch={setSearch} t={t} lang={lang} onChanged={onChanged} />
                {tab === "active" && <Rules data={data} t={t} lang={lang} />}
              </>
            )}
            <Note>{t("fc_note")}</Note>
          </>
        )}
      </Loaded>
    </Shell>
  );
}
