// Accounting: Expenses (Order 35.2). Recorded business expenses by category, the money actually paid,
// what is still unpaid, payment fees, and every Provider Finance account with what was paid into it and
// what it consumed. Costs, payments and top-ups are different things and are shown apart, never added.
// The page only reflects the server: every read and change is authorized there.
import { useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";

import { addExpenseFn, classifyProviderFn, consolidateProviderMonthsFn, loadExpensesFn, setStatementRequirementFn } from "@/lib/accounting/expenses.functions";
import {
  EXPENSE_BREAKDOWNS, NO_DEPARTMENT, classOf, expenseBreakdown, isExpenseNature, monthsBetween, overdueStatements, providerLines, summarizeExpenses,
  type ExpenseBreakdown, type ExpenseSummary, type ExpensesData, type ExpensesPatch, type ExpensesSearch, type ProviderLine,
} from "@/lib/accounting/expenses";
import { isDateText } from "@/lib/accounting/income";
import { hasAccounting } from "@/lib/accounting/model";
import type { Lang } from "@/lib/i18n/types";

import { DepartmentField, expenseLabels } from "./expenses-forms";
import { ExpenseRecords } from "./expenses-records";
import { Reconcile } from "./expenses-reconcile";
import { Line, MoneyText, NotReady, PeriodBar, bucketLabel } from "./income";
import { EntryFields, emptyEntry, entryOf, type EntryValue } from "./income-entry";
import { when } from "./income-records";
import {
  Field, IDLE, Loaded, Note, Shell, StatusLine, card, chip, heading, hint, plainButton, primaryButton,
  useAccountingQuery, useAc, useRefreshAccounting, wide, type Status, type Tr,
} from "./shared";

function SummaryCard({ s, data, t }: { s: ExpenseSummary; data: ExpensesData; t: Tr }) {
  const c = s.currency;
  const name = (id: string | null) => (id ? data.categories.find((x) => x.id === id)?.name ?? id : t("no_category"));
  const overdue = data.overdue.find((o) => o.currency === c);
  return (
    <section className={card} aria-label={c || t("currency_unknown")}>
      <h3 className={heading}>{c || t("currency_unknown")}</h3>
      <dl className="mt-2">
        {s.byCategory.map((line) => <Line key={line.categoryId ?? ""} label={name(line.categoryId)}><MoneyText m={line.money} currency={c} t={t} /></Line>)}
        <Line label={t("exp_line_total")} strong><MoneyText m={s.expenses} currency={c} t={t} /></Line>
        <Line label={t("exp_line_unpaid")} indent>
          {s.outstanding.count > 0 && s.outstanding.amount !== null ? <>{s.outstanding.amount} {c} <span className={hint}>({s.outstanding.count})</span></> : <span className="text-muted-foreground">—</span>}
        </Line>
        {overdue && overdue.count > 0 && (
          <Line label={t("exp_line_overdue")} indent>
            <span className="text-destructive">{overdue.amount ?? "?"} {c}</span> <span className={hint}>({overdue.count}{overdue.since ? ` · ${t("exp_overdue_since")} ${overdue.since}` : ""})</span>
          </Line>
        )}
        <Line label={t("line_fees")}><MoneyText m={s.fees} currency={c} t={t} /></Line>
        <Line label={t("exp_line_payments")} strong><MoneyText m={s.payments} currency={c} t={t} /></Line>
      </dl>
    </section>
  );
}

/** The accounting class of a provider account: its expense category and optional department, from a month on. */
function ClassForm({ accountId, data, t, onDone }: { accountId: string; data: ExpensesData; t: Tr; onDone: () => void }) {
  const save = useServerFn(classifyProviderFn);
  const refresh = useRefreshAccounting();
  const thisMonth = `${data.today.slice(0, 7)}-01`;
  const now = classOf(data.classes, accountId, thisMonth);
  const [category, setCategory] = useState(now?.categoryId ?? "");
  const [department, setDepartment] = useState(now?.departmentId ?? "");
  const [month, setMonth] = useState(thisMonth.slice(0, 7));
  const [reason, setReason] = useState("");
  const [earlier, setEarlier] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);
  const from = /^\d{4}-\d{2}$/.test(month) ? `${month}-01` : null;
  const back = from !== null && from < thisMonth;
  const ready = from !== null && (!back || (earlier && reason.trim().length >= 3));
  async function submit() {
    if (!from || !ready) return;
    setBusy(true);
    setStatus(IDLE);
    try {
      const result = await save({ data: {
        accountId, categoryId: category || null, departmentId: department || null, from, confirmEarlier: back && earlier, reason: reason.trim() || null,
      } });
      if (result.ok) { await refresh(); onDone(); } else setStatus({ kind: "error", code: result.code });
    } catch {
      setStatus({ kind: "error", code: "failed" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mt-2 space-y-3 rounded-xl border border-border/60 bg-background/60 p-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t("exp_field_category")}>
          <select className={wide} value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">{t("class_unassigned")}</option>
            {data.categories.filter((c) => c.active || c.id === category).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label={t("exp_field_department")}>
          <select className={wide} value={department} onChange={(e) => setDepartment(e.target.value)}>
            <option value="">{t("class_unassigned")}</option>
            {data.departments.filter((d) => d.active || d.id === department).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </Field>
        <Field label={t("class_from")}>
          <input type="month" className={wide} value={month} onChange={(e) => { setMonth(e.target.value); setEarlier(false); }} />
        </Field>
      </div>
      <p className={hint}>{t("class_rule")}</p>
      {back && (
        <>
          <Field label={t("class_reason")}>
            <input className={wide} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <label className="flex items-start gap-2 text-sm text-foreground">
            <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={earlier} onChange={(e) => setEarlier(e.target.checked)} />
            <span className="min-w-0">{t("class_confirm_earlier")}</span>
          </label>
        </>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={primaryButton} disabled={busy || !ready} onClick={() => void submit()}>{t("save")}</button>
        <button type="button" className={plainButton} onClick={onDone}>{t("cancel")}</button>
        <StatusLine status={status} t={t} />
      </div>
    </div>
  );
}

/** Whether a monthly statement is expected for the account. A setting only: it decides what is reported as missing. */
function RequirementField({ accountId, value, t }: { accountId: string; value: "required" | "not_applicable" | null; t: Tr }) {
  const save = useServerFn(setStatementRequirementFn);
  const refresh = useRefreshAccounting();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);
  async function change(next: string) {
    if (next !== "required" && next !== "not_applicable" && next !== "not_configured") return;
    setBusy(true);
    setStatus(IDLE);
    try {
      const result = await save({ data: { accountId, statement: next } });
      if (result.ok) await refresh(); else setStatus({ kind: "error", code: result.code });
    } catch {
      setStatus({ kind: "error", code: "failed" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <span className="mt-1 flex flex-wrap items-center gap-2">
      <select aria-label={t("exp_req_label")} title={t("exp_req_note")} disabled={busy} value={value ?? "not_configured"} onChange={(e) => void change(e.target.value)}
        className="h-8 min-w-0 rounded-md border border-border/60 bg-background px-2 text-xs text-foreground">
        <option value="not_configured">{t("exp_req_not_configured")}</option>
        <option value="required">{t("exp_req_required")}</option>
        <option value="not_applicable">{t("exp_req_not_applicable")}</option>
      </select>
      <StatusLine status={status} t={t} />
    </span>
  );
}

function ProviderCard({ line, data, onReconcile, t, lang }: { line: ProviderLine; data: ExpensesData; onReconcile: () => void; t: Tr; lang: Lang }) {
  const a = line.account;
  const [classing, setClassing] = useState(false);
  const cls = classOf(data.classes, a.id, data.lastMonth);
  const late = useMemo(() => overdueStatements(data).filter((s) => s.accountId === a.id), [data, a.id]);
  const named = (id: string | null | undefined, names: { id: string; name: string }[]) => (id ? names.find((x) => x.id === id)?.name ?? id : t("class_unassigned"));
  const span = (from: string, to: string) => (from.length > 10 ? `${when(from, lang, data.timeZone)} — ${when(to, lang, data.timeZone)}` : `${from} — ${to}`);
  const none = <span className="text-muted-foreground">—</span>;
  const list = (items: { currency: string; amount: string | null }[]) =>
    items.length === 0 ? none : items.map((i) => `${i.amount ?? "?"} ${i.currency}`).join(" · ");
  return (
    <li className="rounded-xl border border-border/60 bg-background/60 p-3">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-foreground">{a.providerName} — {a.serviceName}</p>
          <p className={hint}>{t(`exp_billing_${a.billingMethod}`)} · {a.currency}{a.monitoring ? "" : ` · ${t("exp_account_off")}`}</p>
          <p className={hint}>{t("exp_field_category")}: {named(cls?.categoryId, data.categories)} · {t("exp_field_department")}: {named(cls?.departmentId, data.departments)}</p>
          <p className={hint}>{t("exp_req_label")}: <span className={a.statement === null ? "text-destructive" : ""}>{t(`exp_req_${a.statement ?? "not_configured"}`)}</span></p>
          {hasAccounting(data.rights, "manage_settings") && <RequirementField accountId={a.id} value={a.statement} t={t} />}
          {hasAccounting(data.rights, "manage_settings") && !classing && (
            <button type="button" className="mt-1 text-xs text-primary underline-offset-2 hover:underline" onClick={() => setClassing(true)}>{t("class_open")}</button>
          )}
        </div>
        <button type="button" className={plainButton} onClick={onReconcile}>{t("exp_reconcile")}</button>
      </div>
      {classing && <ClassForm accountId={a.id} data={data} t={t} onDone={() => setClassing(false)} />}
      <dl className="mt-2">
        <Line label={t("exp_prov_topups")}>{list(line.topups)}</Line>
        <Line label={`${t("exp_prov_confirmed")} (${line.confirmedMonths})`}>{list(line.confirmed)}</Line>
        <Line label={t("exp_prov_reported")}>{line.reported !== null ? `${line.reported} ${a.currency}` : none}</Line>
        <Line label={t("exp_prov_estimated")}>{line.estimated !== null ? `${line.estimated} ${a.currency}` : none}</Line>
        {line.unpaid.length > 0 && <Line label={t("exp_prov_unpaid")}>{list(line.unpaid)}</Line>}
        {late.length > 0 && (
          <Line label={t("exp_prov_overdue")}>
            <span className="text-destructive">{late.map((s) => `${s.month.slice(0, 7)}: ${s.amount} ${s.currency} (${s.dueDate})`).join(" · ")}</span>
          </Line>
        )}
        <Line label={t("exp_prov_balance")}>
          {a.balance ? <>{a.balance.amount} {a.currency} <span className={hint}>· {t(`exp_balance_${a.balance.kind}`)} · {when(a.balance.at, lang, data.timeZone)}</span></> : <span className="text-xs text-muted-foreground">{t("exp_not_recorded")}</span>}
        </Line>
      </dl>
      {(line.missingMonths.length > 0 || line.unknownOps > 0 || line.otherCurrency > 0 || line.partial.length > 0 || line.excluded.length > 0) && (
        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
          {line.partial.map((p) => <li key={p.month}>{t("exp_days_counted")}: {p.from} — {p.to}</li>)}
          {line.missingDays.map((p) => <li key={`missing-${p.month}`}>{t("exp_days_missing")}: {p.from} — {p.to}</li>)}
          {line.excluded.map((x, i) => (
            <li key={`${x.kind}-${x.from}-${i}`}>
              {t(`exp_excluded_${x.kind}`)}: {span(x.from, x.to)}{x.amount !== null && x.currency ? ` · ${x.amount} ${x.currency}` : ""} — {t("exp_excluded_note")}
            </li>
          ))}
          {line.missingMonths.length > 0 && <li>{t("exp_months_missing")}: {line.missingMonths.map((m) => m.slice(0, 7)).join(", ")}</li>}
          {line.unknownOps > 0 && <li>{line.unknownOps} {t("exp_unknown_ops")}</li>}
          {line.otherCurrency > 0 && <li>{line.otherCurrency} {t("exp_other_currency")}</li>}
        </ul>
      )}
    </li>
  );
}

function Providers({ data, setSearch, t, lang }: { data: ExpensesData; setSearch: (patch: ExpensesPatch) => void; t: Tr; lang: Lang }) {
  const consolidate = useServerFn(consolidateProviderMonthsFn);
  const refresh = useRefreshAccounting();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);
  const all = useMemo(() => providerLines(data), [data]);
  // With a department chosen, only the accounts classed under it (or under none) are shown.
  const lines = useMemo(() => all.filter((line) => {
    if (data.department === null) return true;
    const dept = classOf(data.classes, line.account.id, data.lastMonth)?.departmentId ?? null;
    return data.department === NO_DEPARTMENT ? dept === null : dept === data.department;
  }), [all, data.department, data.classes, data.lastMonth]);
  const months = useMemo(() => monthsBetween(data.firstMonth, data.lastMonth).filter((m) => m <= data.today), [data.firstMonth, data.lastMonth, data.today]);
  const oldest = data.months.reduce<string | null>((min, m) => (min === null || m.computedAt < min ? m.computedAt : min), null);
  async function update() {
    setBusy(true);
    setStatus(IDLE);
    try {
      // A limited number of months per request; each month is worked out on its own.
      for (let i = 0; i < months.length; i += 12) {
        const result = await consolidate({ data: { months: months.slice(i, i + 12) } });
        if (!result.ok) { setStatus({ kind: "error", code: result.code }); return; }
      }
      setStatus({ kind: "saved" });
    } catch {
      setStatus({ kind: "error", code: "failed" });
    } finally {
      setBusy(false);
      await refresh();
    }
  }
  const open = (accountId: string) => {
    setSearch({ account: accountId, month: data.lastMonth <= data.today ? data.lastMonth : null });
    document.getElementById("reconciliation")?.scrollIntoView({ block: "start" });
  };
  return (
    <section className={`${card} space-y-3`}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
        <h2 className={heading}>{t("exp_prov_title")}</h2>
        {hasAccounting(data.rights, "confirm_reconciliations") && months.length > 0 && months.length <= 120 && (
          <button type="button" className={plainButton} disabled={busy} onClick={() => void update()}>{busy ? t("preparing") : t("exp_prov_update")}</button>
        )}
      </div>
      <StatusLine status={status} t={t} />
      <p className={hint}>
        {t("exp_prov_rule")}{!data.wholeMonths ? ` ${t("exp_prov_whole_months")}` : ""}
        {oldest ? ` ${t("exp_prov_computed")}: ${when(oldest, lang, data.timeZone)}.` : ""}
      </p>
      {lines.length === 0 ? <p className={hint}>{t("exp_no_accounts")}</p> : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {lines.map((line) => <ProviderCard key={line.account.id} line={line} data={data} onReconcile={() => open(line.account.id)} t={t} lang={lang} />)}
        </ul>
      )}
    </section>
  );
}

function BreakdownTable({ data, by, setBy, t, lang }: { data: ExpensesData; by: ExpenseBreakdown; setBy: (by: ExpenseBreakdown) => void; t: Tr; lang: Lang }) {
  const lines = useMemo(() => expenseBreakdown(data, by), [data, by]);
  const label = (key: string): string => {
    if (by === "type") return t(`exp_nature_${key}`);
    if (by === "source") {
      if (key.startsWith("account:")) { const a = data.accounts.find((x) => `account:${x.id}` === key); return a ? `${a.providerName} — ${a.serviceName}` : key; }
      return key ? data.sources.find((s) => s.id === key)?.name ?? key : t("no_source");
    }
    if (by === "category") return key ? data.categories.find((c) => c.id === key)?.name ?? key : t("no_category");
    if (by === "department") return key ? data.departments.find((d) => d.id === key)?.name ?? key : t("dept_none");
    const [bucket = "", nature = ""] = key.split("|");
    return `${bucketLabel(bucket, data.byDay, lang)} · ${isExpenseNature(nature) ? t(`exp_nature_${nature}`) : nature}`;
  };
  return (
    <section className={`${card} space-y-3`}>
      <div className="flex flex-wrap items-center gap-1.5">
        <h2 className={`${heading} mr-2`}>{t("breakdown")}</h2>
        {EXPENSE_BREAKDOWNS.map((b) => <button key={b} type="button" aria-pressed={by === b} className={chip(by === b)} onClick={() => setBy(b)}>{t(`by_${b}`)}</button>)}
      </div>
      {lines.length === 0 ? <p className={hint}>{t("no_records")}</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[26rem] text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="py-1 pr-3 font-normal">{t("col_what")}</th>
                <th className="py-1 pr-3 text-right font-normal">{t("col_amount")}</th>
                <th className="py-1 text-right font-normal">{t("records_n")}</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => (
                <tr key={`${line.key}|${line.currency}|${line.basis}`} className="border-t border-border/40">
                  <td className="py-1.5 pr-3 text-foreground">
                    {label(line.key)}{line.basis !== "recorded" && <span className={hint}> · {t(`exp_basis_${line.basis}`)}</span>}
                  </td>
                  <td className="py-1.5 pr-3 text-right tabular-nums text-foreground"><MoneyText m={line.money} currency={line.currency} t={t} /></td>
                  <td className="py-1.5 text-right tabular-nums text-muted-foreground">{line.basis === "recorded" ? line.money.count : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {by !== "period" && by !== "type" && <p className={hint}>{t("exp_breakdown_rule")}</p>}
    </section>
  );
}

function ManualExpense({ data, t, lang }: { data: ExpensesData; t: Tr; lang: Lang }) {
  const save = useServerFn(addExpenseFn);
  const refresh = useRefreshAccounting();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState<EntryValue>(() => emptyEntry(data.reportingCurrency, data.today));
  const [paid, setPaid] = useState(false);
  const [paymentDate, setPaymentDate] = useState(data.today);
  const [due, setDue] = useState("");
  const [department, setDepartment] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);
  // One key per distinct entry: sending the same entry again gives the same record, never a second one.
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const sources = useMemo(() => data.sources.filter((s) => s.active && !s.automatic), [data.sources]);
  const categories = useMemo(() => data.categories.filter((c) => c.active), [data.categories]);
  const departments = useMemo(() => data.departments.filter((d) => d.active), [data.departments]);
  const entry = entryOf(value);
  const ready = entry !== null && (!paid || isDateText(paymentDate)) && (paid || due === "" || isDateText(due)) && confirmed;
  async function submit() {
    if (!entry || !ready) return;
    const body = { ...entry, departmentId: department || null, paid, paymentDate: paid ? paymentDate : null, dueDate: !paid && due ? due : null };
    const signature = JSON.stringify(body);
    if (attempt.current?.signature !== signature) attempt.current = { signature, key: crypto.randomUUID() };
    setBusy(true);
    setStatus(IDLE);
    try {
      const result = await save({ data: { ...body, clientKey: attempt.current.key } });
      if (result.ok) {
        attempt.current = null;
        setValue(emptyEntry(data.reportingCurrency, data.today));
        setPaid(false);
        setDue("");
        setDepartment("");
        setConfirmed(false);
        setStatus({ kind: "saved" });
        await refresh();
      } else {
        setStatus({ kind: "error", code: result.code });
      }
    } catch {
      setStatus({ kind: "error", code: "failed" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={`${card} space-y-3`}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
        <h2 className={heading}>{t("exp_manual_title")}</h2>
        <button type="button" className={plainButton} aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? t("cancel") : t("exp_manual_open")}</button>
      </div>
      <StatusLine status={status} t={t} />
      {open && (sources.length === 0 || categories.length === 0 ? <p className={hint}>{t("exp_manual_need_setup")}</p> : (
        <>
          <EntryFields value={value} onChange={(next) => { setValue(next); setConfirmed(false); }} sources={sources} categories={categories} t={t} lang={lang} labels={expenseLabels(t)} />
          <div className="grid gap-3 sm:grid-cols-2">
            {departments.length > 0 && <DepartmentField value={department} onChange={(id) => { setDepartment(id); setConfirmed(false); }} departments={departments} t={t} />}
            <Field label={t("exp_field_status")}>
              <select className={wide} value={paid ? "paid" : "unpaid"} onChange={(e) => { setPaid(e.target.value === "paid"); setConfirmed(false); }}>
                <option value="unpaid">{t("exp_status_unpaid")}</option>
                <option value="paid">{t("exp_status_paid")}</option>
              </select>
            </Field>
            {!paid && (
              <Field label={t("exp_due_optional")} note={t("exp_due_note")}>
                <input type="date" className={wide} value={due} onChange={(e) => { setDue(e.target.value); setConfirmed(false); }} />
              </Field>
            )}
            {paid && (
              <Field label={t("exp_pay_date")}>
                <input type="date" className={wide} value={paymentDate} onChange={(e) => { setPaymentDate(e.target.value); setConfirmed(false); }} />
              </Field>
            )}
          </div>
          <p className={hint}>{t("exp_manual_note")}</p>
          <label className="flex items-start gap-2 text-sm text-foreground">
            <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={confirmed} disabled={!entry} onChange={(e) => setConfirmed(e.target.checked)} />
            <span className="min-w-0">{t("exp_manual_confirm")}</span>
          </label>
          <button type="button" className={primaryButton} disabled={busy || !ready} onClick={() => void submit()}>{t("manual_save")}</button>
        </>
      ))}
    </section>
  );
}

export function ExpensesPage({ search, setSearch }: { search: ExpensesSearch; setSearch: (patch: ExpensesPatch) => void }) {
  const { t, lang } = useAc();
  const load = useServerFn(loadExpensesFn);
  const period = search.period ?? "month";
  const from = search.from ?? null;
  const to = search.to ?? null;
  const department = search.dept ?? null;
  const askable = period !== "custom" || (from !== null && to !== null && from <= to);
  const q = useAccountingQuery(["expenses", period, from, to, department], () => load({ data: { period, from, to, department } }), askable);
  return (
    <Shell t={t} title={t("sec_expenses")} intro={t("exp_intro")}>
      <PeriodBar key={`${period}|${from ?? ""}|${to ?? ""}`} search={search} setSearch={setSearch} t={t} />
      {!askable ? <p className={hint}>{t("choose_dates")}</p> : (
        <Loaded q={q} t={t}>
          {(data) => {
            const summaries = summarizeExpenses(data);
            return (
              <>
                <p className={hint}>{data.from} — {data.to} · {t("period_zone")}: {data.timeZone}</p>
                {data.departments.length > 0 && (
                  <div className="sm:max-w-xs">
                    <Field label={t("dept_filter")}>
                      <select className={wide} value={data.department ?? ""} onChange={(e) => setSearch({ dept: e.target.value || null })}>
                        <option value="">{t("dept_all")}</option>
                        <option value={NO_DEPARTMENT}>{t("dept_none")}</option>
                        {data.departments.map((d) => <option key={d.id} value={d.id}>{d.name}{d.active ? "" : ` (${t("inactive")})`}</option>)}
                      </select>
                    </Field>
                  </div>
                )}
                {!data.ready && <NotReady data={data} t={t} />}
                {data.ready && (summaries.length === 0 ? <Note>{t("exp_no_records")}</Note> : (
                  <>
                    <div className="grid gap-3 lg:grid-cols-2">{summaries.map((s) => <SummaryCard key={s.currency} s={s} data={data} t={t} />)}</div>
                    <p className={hint}>{t("exp_summary_rule")} {t("currencies_apart")}</p>
                    <BreakdownTable data={data} by={search.by ?? "period"} setBy={(by) => setSearch({ by })} t={t} lang={lang} />
                  </>
                ))}
                <Providers data={data} setSearch={setSearch} t={t} lang={lang} />
                <Reconcile data={data} search={search} setSearch={setSearch} t={t} lang={lang} />
                {hasAccounting(data.rights, "edit_records") && <ManualExpense data={data} t={t} lang={lang} />}
                {hasAccounting(data.rights, "view_expense_details") && <ExpenseRecords data={data} t={t} lang={lang} />}
              </>
            );
          }}
        </Loaded>
      )}
    </Shell>
  );
}
