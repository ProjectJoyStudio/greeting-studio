// Accounting: monthly reconciliation of one provider account (Order 35.2). Everything shown is read
// from Provider Finance records and from Accounting's own statements; no provider is contacted. A
// figure that cannot be worked out is named as missing, never shown as zero.
import { useRef, useState, type ReactNode } from "react";
import { useServerFn } from "@tanstack/react-start";

import { confirmStatementFn, loadReconciliationFn } from "@/lib/accounting/expenses.functions";
import {
  deadlinePassed, paidAfterUse, reconcile, subAmounts,
  type EdgeBalance, type ExpensesData, type ExpensesPatch, type ExpensesSearch, type ProviderUsage, type Reconciliation,
} from "@/lib/accounting/expenses";
import { recordTarget, type DocTarget } from "@/lib/accounting/documents";
import { AMOUNT_TEXT, isDateText } from "@/lib/accounting/income";
import { hasAccounting } from "@/lib/accounting/model";
import type { Lang } from "@/lib/i18n/types";

import { CorrectExpenseForm, DeadlineForm, PayForm } from "./expenses-forms";
import { Line } from "./income";
import { when } from "./income-records";
import { DocsScope, SupportingDocs } from "./record-docs";
import {
  Badge, Field, IDLE, Loaded, StatusLine, area, card, heading, hint, plainButton, primaryButton,
  useAccountingQuery, useRefreshAccounting, wide, type Status, type Tr,
} from "./shared";

const missing = (text: string): ReactNode => <span className="text-xs font-normal text-muted-foreground">{text}</span>;

function ConfirmStatement({ r, today, t }: { r: Reconciliation; today: string; t: Tr }) {
  const save = useServerFn(confirmStatementFn);
  const refresh = useRefreshAccounting();
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState(r.account.currency);
  const [date, setDate] = useState(today);
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  // Optional, and only where the statement is paid after use: a prepaid account pays by its top-ups.
  const [due, setDue] = useState("");
  const withDue = paidAfterUse(r.account.billingMethod);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const value = amount.trim().replace(",", ".");
  const ready = AMOUNT_TEXT.test(value) && /^[A-Z]{3}$/.test(currency) && isDateText(date) && reference.trim().length > 0 && (due === "" || isDateText(due)) && confirmed;
  const touch = () => setConfirmed(false);
  async function submit() {
    if (!ready) return;
    const signature = `${value}|${currency}|${date}|${reference.trim()}|${note.trim()}|${due}`;
    if (attempt.current?.signature !== signature) attempt.current = { signature, key: crypto.randomUUID() };
    setBusy(true);
    setStatus(IDLE);
    try {
      const result = await save({ data: {
        accountId: r.account.id, month: r.month, amount: value, currency, date, reference: reference.trim(), note: note.trim() || null,
        dueDate: withDue && due ? due : null, clientKey: attempt.current.key,
      } });
      setStatus(result.ok ? { kind: "saved" } : { kind: "error", code: result.code });
      if (result.ok) await refresh();
    } catch {
      setStatus({ kind: "error", code: "failed" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-3 rounded-xl border border-border/60 bg-background/60 p-3">
      <h4 className={heading}>{t("exp_statement_title")}</h4>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("exp_statement_amount")}>
          <input className={wide} inputMode="decimal" maxLength={18} value={amount} onChange={(e) => { setAmount(e.target.value); touch(); }} />
        </Field>
        <Field label={t("field_currency")}>
          <input className={wide} maxLength={3} value={currency} onChange={(e) => { setCurrency(e.target.value.toUpperCase()); touch(); }} />
        </Field>
        <Field label={t("exp_statement_ref")}>
          <input className={wide} maxLength={200} value={reference} onChange={(e) => { setReference(e.target.value); touch(); }} />
        </Field>
        <Field label={t("exp_statement_date")}>
          <input type="date" className={wide} value={date} onChange={(e) => { setDate(e.target.value); touch(); }} />
        </Field>
        {withDue && (
          <Field label={t("exp_due_optional")} note={t("exp_due_note")}>
            <input type="date" className={wide} value={due} onChange={(e) => { setDue(e.target.value); touch(); }} />
          </Field>
        )}
      </div>
      <Field label={t("field_note")}>
        <textarea className={area} rows={2} maxLength={1000} value={note} onChange={(e) => { setNote(e.target.value); touch(); }} />
      </Field>
      <p className={hint}>{t("exp_statement_note")}</p>
      <label className="flex items-start gap-2 text-sm text-foreground">
        <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
        <span className="min-w-0">{t("exp_statement_confirm")}</span>
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={primaryButton} disabled={busy || !ready} onClick={() => void submit()}>{t("exp_statement_save")}</button>
        <StatusLine status={status} t={t} />
      </div>
    </div>
  );
}

function View({ r, data, t, lang }: { r: Reconciliation; data: ExpensesData; t: Tr; lang: Lang }) {
  const [form, setForm] = useState<"none" | "correct" | "pay" | "deadline">("none");
  const v = reconcile(r);
  const c = r.account.currency;
  const amount = (value: string | null) => (value === null ? missing(t("exp_not_recorded")) : `${value} ${c}`);
  const balance = (b: Reconciliation["opening"], none: string) =>
    b ? <>{b.amount} {c} <span className={hint}>· {t(`exp_balance_${b.kind}`)} · {when(b.at, lang, r.timeZone)}</span></> : missing(t(none));
  // What the recorded balance says about the edge of the month itself: exact, calculated, estimated or only nearby.
  const edge = (e: EdgeBalance) => (
    <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
      {e.amount !== null ? <span>{e.amount} {c}</span> : <span className="text-xs text-muted-foreground">{t("exp_edge_unknown")}</span>}
      <Badge tone={e.kind === "exact" ? "good" : e.kind === "calculated" ? "muted" : "warn"}>{t(`exp_edge_${e.kind}`)}</Badge>
    </span>
  );
  const ops = (u: ProviderUsage) => (u.unknownOps > 0 ? <span className={hint}> · {u.unknownOps} {t("exp_unknown_ops")}</span> : null);
  const st = r.statement;
  const monthTarget: DocTarget = { kind: "provider_month", id: r.account.id, month: r.monthFrom };
  const accountSource = data.sources.find((s) => s.providerAccountId === r.account.id)?.id ?? "";
  const owed = st && st.amount !== null && paidAfterUse(r.account.billingMethod) ? subAmounts(st.amount, st.paid ?? "0") : null;
  const unpaid = owed !== null && !owed.startsWith("-") && !/^0+\.0+$/.test(owed) ? owed : null;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={v.status === "confirmed" ? "good" : "warn"}>{t(`exp_status_${v.status}`)}</Badge>
        <span className={hint}>{t(`exp_billing_${r.account.billingMethod}`)}</span>
      </div>
      <dl>
        <Line label={t("exp_rec_opening")}>{balance(r.opening, "exp_no_opening")}</Line>
        {v.openingEdge && <Line label={t("exp_edge_opening")} indent>{edge(v.openingEdge)}</Line>}
        <Line label={t("exp_rec_topups")}>{amount(r.topups.amount)}{r.topups.count > 0 && <span className={hint}> ({r.topups.count})</span>}</Line>
        <Line label={t("exp_rec_reported")}>{amount(v.reported)}</Line>
        <Line label={t("exp_rec_estimated")}>{amount(v.estimated)}{ops(r.usage)}</Line>
        <Line label={t("exp_rec_statement")}>
          {st && st.amount !== null && st.currency ? <>{st.amount} {st.currency} <span className={hint}>· {st.reference}{st.documentDate ? ` · ${st.documentDate}` : ""}</span></> : missing(t("exp_not_confirmed"))}
        </Line>
        {st && unpaid !== null && (
          <Line label={t("exp_due")} indent>
            {st.dueDate ? <span className="inline-flex flex-wrap items-center justify-end gap-1.5"><span>{st.dueDate}</span>{deadlinePassed(st.dueDate, data.today) && <Badge tone="bad">{t("exp_overdue")}</Badge>}</span> : missing(t("exp_not_recorded"))}
          </Line>
        )}
        <Line label={t("exp_rec_adjustments")}>{amount(r.adjustments.amount)}</Line>
        <Line label={t("exp_rec_calculated")} strong>
          {v.calculated !== null ? <>{v.calculated} {c}{v.calculatedUntil && <span className="text-xs font-normal text-muted-foreground"> · {when(v.calculatedUntil, lang, r.timeZone)}</span>}</> : missing(t("exp_no_calculation"))}
        </Line>
        <Line label={t("exp_rec_closing")}>{balance(r.closing, "exp_no_closing")}</Line>
        {v.closingEdge && <Line label={t("exp_edge_closing")} indent>{edge(v.closingEdge)}</Line>}
        <Line label={t("exp_rec_difference")} strong>{v.difference !== null ? `${v.difference} ${c}` : missing(t("exp_no_difference"))}</Line>
        {v.statementDifference !== null && <Line label={t("exp_rec_statement_difference")}>{v.statementDifference} {c}</Line>}
      </dl>
      {v.limits.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
          {v.limits.map((limit) => <li key={limit}>{t(`exp_limit_${limit}`)}</li>)}
        </ul>
      )}
      <p className={hint}>{t("exp_rec_rule")} {t("exp_edge_rule")}</p>
      {st && (
        <div className="space-y-2">
          <p className={hint}>{t("exp_statement_by")}: {st.confirmedBy ?? "—"} · {when(st.confirmedAt, lang, r.timeZone)}{st.note ? ` · ${st.note}` : ""}</p>
          {form === "none" && (
            <div className="flex flex-wrap gap-2">
              {hasAccounting(data.rights, "correct_records") && <button type="button" className={plainButton} onClick={() => setForm("correct")}>{t("correct_open")}</button>}
              {unpaid !== null && hasAccounting(data.rights, "edit_records") && <button type="button" className={plainButton} onClick={() => setForm("pay")}>{t("exp_pay_open")}</button>}
              {unpaid !== null && hasAccounting(data.rights, "confirm_reconciliations") && <button type="button" className={plainButton} onClick={() => setForm("deadline")}>{t(st.dueDate ? "exp_due_change" : "exp_due_open")}</button>}
            </div>
          )}
          {form === "correct" && (
            <CorrectExpenseForm t={t} lang={lang} sources={[]} categories={[]} departments={[]} onDone={() => setForm("none")} record={{
              id: st.id, kind: "statement", sourceId: null, categoryId: null, departmentId: null, amount: st.amount, currency: st.currency,
              date: st.documentDate ?? data.today, reference: st.reference, note: st.note,
            }} />
          )}
          {form === "deadline" && unpaid !== null && <DeadlineForm recordId={st.id} current={st.dueDate} t={t} onDone={() => setForm("none")} />}
          {form === "pay" && unpaid !== null && st.currency && <PayForm recordId={st.id} unpaid={unpaid} currency={st.currency} today={data.today} t={t} onDone={() => setForm("none")} />}
        </div>
      )}
      {!st && hasAccounting(data.rights, "confirm_reconciliations") && <ConfirmStatement r={r} today={data.today} t={t} />}
      <DocsScope targets={[monthTarget, ...(st ? [recordTarget(st.id)] : [])]}>
        <div>
          <p className={hint}>{t("doc_month_title")}</p>
          <SupportingDocs target={monthTarget} rights={data.rights} sources={data.sources} t={t}
            defaults={{ docType: "provider_invoice", sourceId: accountSource, periodStart: r.monthFrom, periodEnd: r.monthTo, currency: "" }} />
        </div>
        {st && (
          <div>
            <p className={hint}>{t("doc_statement_title")}</p>
            <SupportingDocs target={recordTarget(st.id)} rights={data.rights} sources={data.sources} t={t} defaults={{
              docType: "provider_statement", sourceId: accountSource, periodStart: r.monthFrom, periodEnd: r.monthTo,
              documentDate: st.documentDate ?? "", amount: st.amount ?? "", currency: st.amount !== null ? st.currency ?? "" : "", number: st.reference ?? "",
            }} />
          </div>
        )}
      </DocsScope>
      {r.history.length > 1 && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">{t("exp_statement_history")} ({r.history.length})</summary>
          <ul className="mt-1 space-y-1">
            {r.history.map((h) => (
              <li key={h.id} className="break-words">
                {when(h.createdAt, lang, r.timeZone)} · {h.createdBy ?? "—"} · {h.isVoid ? t("rec_cancellation") : `${h.amount ?? "?"} ${h.currency ?? ""} · ${h.reference ?? ""}`}
                {h.reason ? ` · ${t("rec_reason")}: ${h.reason}` : ""}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

export function Reconcile({ data, search, setSearch, t, lang }: {
  data: ExpensesData; search: ExpensesSearch; setSearch: (patch: ExpensesPatch) => void; t: Tr; lang: Lang;
}) {
  const load = useServerFn(loadReconciliationFn);
  const accountId = data.accounts.some((a) => a.id === search.account) ? search.account ?? "" : "";
  const month = search.month ?? data.lastMonth;
  const q = useAccountingQuery(["reconciliation", accountId, month], () => load({ data: { accountId, month } }), accountId !== "");
  return (
    <section id="reconciliation" className={`${card} space-y-3`}>
      <h2 className={heading}>{t("exp_rec_title")}</h2>
      {data.accounts.length === 0 ? <p className={hint}>{t("exp_no_accounts")}</p> : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("exp_rec_account")}>
              <select className={wide} value={accountId} onChange={(e) => setSearch({ account: e.target.value || null })}>
                <option value="">{t("choose")}</option>
                {data.accounts.map((a) => <option key={a.id} value={a.id}>{a.providerName} — {a.serviceName} ({a.currency})</option>)}
              </select>
            </Field>
            <Field label={t("exp_rec_month")}>
              <input type="month" className={wide} value={month.slice(0, 7)} max={data.today.slice(0, 7)}
                onChange={(e) => setSearch({ month: /^\d{4}-\d{2}$/.test(e.target.value) ? `${e.target.value}-01` : null })} />
            </Field>
          </div>
          {accountId !== "" && <Loaded q={q} t={t}>{(r) => <View key={`${r.account.id}|${r.month}|${r.statement?.id ?? ""}`} r={r} data={data} t={t} lang={lang} />}</Loaded>}
        </>
      )}
    </section>
  );
}
