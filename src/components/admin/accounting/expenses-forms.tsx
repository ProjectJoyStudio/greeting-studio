// Small forms shared by the Expenses page (Order 35.2): recording a payment for an expense, and
// correcting or cancelling a record. Each needs the person's explicit confirmation; the server checks
// the right and the values again and keeps the original record.
import { useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";

import { AMOUNT_TEXT, isDateText } from "@/lib/accounting/income";
import { correctExpenseFn, payExpenseFn, setDeadlineFn } from "@/lib/accounting/expenses.functions";
import type { ExpenseKind } from "@/lib/accounting/expenses";
import type { Lang } from "@/lib/i18n/types";

import { EntryFields, entryOf, type EntryLabels, type EntryValue } from "./income-entry";
import { Field, IDLE, StatusLine, area, plainButton, primaryButton, useRefreshAccounting, wide, type Status, type Tr } from "./shared";

const box = "mt-3 space-y-3 rounded-xl border border-border/60 bg-background/60 p-3";
const amountOf = (text: string): string | null => {
  const amount = text.trim().replace(",", ".");
  return AMOUNT_TEXT.test(amount) ? amount : null;
};
export const expenseLabels = (t: Tr): EntryLabels => ({ source: t("exp_field_payee"), category: t("exp_field_category"), date: t("exp_field_date") });

function Confirm({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="flex items-start gap-2 text-sm text-foreground">
      <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="min-w-0">{label}</span>
    </label>
  );
}

/** A payment towards an expense recorded earlier; never more than what is still unpaid. */
export function PayForm({ recordId, unpaid, currency, today, t, onDone }: {
  recordId: string; unpaid: string; currency: string; today: string; t: Tr; onDone: () => void;
}) {
  const save = useServerFn(payExpenseFn);
  const refresh = useRefreshAccounting();
  const [amount, setAmount] = useState(unpaid);
  const [date, setDate] = useState(today);
  const [reference, setReference] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const value = amountOf(amount);
  const ready = value !== null && !/^0+(\.0+)?$/.test(value) && isDateText(date) && confirmed;
  async function submit() {
    if (!ready || value === null) return;
    const signature = `${value}|${date}|${reference.trim()}`;
    if (attempt.current?.signature !== signature) attempt.current = { signature, key: crypto.randomUUID() };
    setBusy(true);
    setStatus(IDLE);
    try {
      const result = await save({ data: { recordId, amount: value, date, reference: reference.trim() || null, clientKey: attempt.current.key } });
      if (result.ok) { await refresh(); onDone(); } else { setStatus({ kind: "error", code: result.code }); }
    } catch {
      setStatus({ kind: "error", code: "failed" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={box}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={`${t("exp_pay_amount")} (${currency})`} note={`${t("exp_unpaid")}: ${unpaid} ${currency}`}>
          <input className={wide} inputMode="decimal" maxLength={18} value={amount} onChange={(e) => { setAmount(e.target.value); setConfirmed(false); }} />
        </Field>
        <Field label={t("exp_pay_date")}>
          <input type="date" className={wide} value={date} onChange={(e) => { setDate(e.target.value); setConfirmed(false); }} />
        </Field>
        <Field label={t("field_reference")}>
          <input className={wide} maxLength={200} value={reference} onChange={(e) => setReference(e.target.value)} />
        </Field>
      </div>
      <Confirm checked={confirmed} onChange={setConfirmed} label={t("exp_pay_confirm")} />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={primaryButton} disabled={busy || !ready} onClick={() => void submit()}>{t("exp_pay_save")}</button>
        <button type="button" className={plainButton} disabled={busy} onClick={onDone}>{t("cancel")}</button>
        <StatusLine status={status} t={t} />
      </div>
    </div>
  );
}

/**
 * The optional payment deadline of an expense or statement. It is kept beside the record, which stays as it
 * is; a change or a removal of a recorded deadline needs a reason, and every entry stays in the history.
 */
export function DeadlineForm({ recordId, current, t, onDone }: { recordId: string; current: string | null; t: Tr; onDone: () => void }) {
  const save = useServerFn(setDeadlineFn);
  const refresh = useRefreshAccounting();
  const [date, setDate] = useState(current ?? "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);
  const changed = date !== (current ?? "");
  const ready = changed && (date === "" || isDateText(date)) && (current === null || reason.trim().length >= 3);
  async function submit() {
    if (!ready) return;
    setBusy(true);
    setStatus(IDLE);
    try {
      const result = await save({ data: { recordId, date: date || null, reason: reason.trim() || null } });
      if (result.ok) { await refresh(); onDone(); } else { setStatus({ kind: "error", code: result.code }); }
    } catch {
      setStatus({ kind: "error", code: "failed" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={box}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("exp_due")} note={current !== null ? t("exp_due_remove_note") : t("exp_due_note")}>
          <input type="date" className={wide} value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        {current !== null && (
          <Field label={t("exp_due_reason")}>
            <input className={wide} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={primaryButton} disabled={busy || !ready} onClick={() => void submit()}>{t("exp_due_save")}</button>
        <button type="button" className={plainButton} disabled={busy} onClick={onDone}>{t("cancel")}</button>
        <StatusLine status={status} t={t} />
      </div>
    </div>
  );
}

export interface Correctable {
  id: string; kind: ExpenseKind; sourceId: string | null; categoryId: string | null; departmentId: string | null;
  amount: string | null; currency: string | null;
  /** The day shown in the date field: the expense day, the payment day or the statement's document date. */
  date: string; reference: string | null; note: string | null;
}
/** A correction or a cancellation by a new linked record, with a reason. */
/** The optional department of an expense: nothing chosen means unassigned, which is a valid expense. */
export function DepartmentField({ value, onChange, departments, t }: {
  value: string; onChange: (id: string) => void; departments: { id: string; name: string }[]; t: Tr;
}) {
  return (
    <Field label={t("exp_field_department")} note={t("dept_optional")}>
      <select className={wide} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t("dept_none")}</option>
        {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
      </select>
    </Field>
  );
}

export function CorrectExpenseForm({ record, sources, categories, departments, t, lang, onDone }: {
  record: Correctable; sources: { id: string; name: string }[]; categories: { id: string; name: string }[];
  departments: { id: string; name: string }[]; t: Tr; lang: Lang; onDone: () => void;
}) {
  const save = useServerFn(correctExpenseFn);
  const refresh = useRefreshAccounting();
  const [action, setAction] = useState<"replace" | "cancel">("replace");
  const [value, setValue] = useState<EntryValue>({
    sourceId: record.sourceId ?? "", categoryId: record.categoryId ?? "", amount: record.amount ?? "", currency: record.currency ?? "",
    date: record.date, reference: record.reference ?? "", note: record.note ?? "",
  });
  const [department, setDepartment] = useState(record.departmentId ?? "");
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(IDLE);
  const set = (patch: Partial<EntryValue>) => { setValue((v) => ({ ...v, ...patch })); setConfirmed(false); };
  const fields = record.kind === "expense" && action === "replace" ? entryOf(value) : null;
  const entry = fields ? { ...fields, departmentId: department || null } : null;
  const amount = amountOf(value.amount);
  const change = record.kind !== "expense" && action === "replace" && amount !== null && isDateText(value.date)
    && (record.kind === "payment" || (/^[A-Z]{3}$/.test(value.currency) && value.reference.trim().length > 0))
    ? { amount, currency: record.kind === "statement" ? value.currency : null, date: value.date, reference: value.reference.trim() || null, note: value.note.trim() || null }
    : null;
  const ready = reason.trim().length >= 3 && confirmed && (action === "cancel" || entry !== null || change !== null);
  async function submit() {
    if (!ready) return;
    setBusy(true);
    setStatus(IDLE);
    try {
      const result = await save({ data: { recordId: record.id, action, reason: reason.trim(), entry, change } });
      if (result.ok) { await refresh(); onDone(); } else { setStatus({ kind: "error", code: result.code }); }
    } catch {
      setStatus({ kind: "error", code: "failed" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={box}>
      <div className="space-y-1.5">
        {(["replace", "cancel"] as const).map((a) => (
          <label key={a} className="flex items-start gap-2 text-sm text-foreground">
            <input type="radio" name={`correct-${record.id}`} className="mt-0.5 h-4 w-4 shrink-0" checked={action === a} onChange={() => { setAction(a); setConfirmed(false); }} />
            <span className="min-w-0">{t(`correct_${a}`)}</span>
          </label>
        ))}
      </div>
      {action === "replace" && record.kind === "expense" && (
        <>
          <EntryFields value={value} onChange={(next) => { setValue(next); setConfirmed(false); }} sources={sources} categories={categories} t={t} lang={lang} labels={expenseLabels(t)} />
          {departments.length > 0 && <DepartmentField value={department} onChange={(id) => { setDepartment(id); setConfirmed(false); }} departments={departments} t={t} />}
        </>
      )}
      {action === "replace" && record.kind !== "expense" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={`${t("field_amount")}${record.kind === "payment" && record.currency ? ` (${record.currency})` : ""}`}>
            <input className={wide} inputMode="decimal" maxLength={18} value={value.amount} onChange={(e) => set({ amount: e.target.value })} />
          </Field>
          {record.kind === "statement" && (
            <Field label={t("field_currency")}>
              <input className={wide} maxLength={3} value={value.currency} onChange={(e) => set({ currency: e.target.value.toUpperCase() })} />
            </Field>
          )}
          <Field label={t(record.kind === "payment" ? "exp_pay_date" : "exp_statement_date")}>
            <input type="date" className={wide} value={value.date} onChange={(e) => set({ date: e.target.value })} />
          </Field>
          <Field label={t(record.kind === "payment" ? "field_reference" : "exp_statement_ref")}>
            <input className={wide} maxLength={200} value={value.reference} onChange={(e) => set({ reference: e.target.value })} />
          </Field>
          <div className="sm:col-span-2">
            <Field label={t("field_note")}>
              <textarea className={area} rows={2} maxLength={1000} value={value.note} onChange={(e) => set({ note: e.target.value })} />
            </Field>
          </div>
        </div>
      )}
      <Field label={t("correct_reason")}>
        <textarea className={area} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <Confirm checked={confirmed} onChange={setConfirmed} label={t("correct_confirm")} />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={primaryButton} disabled={busy || !ready} onClick={() => void submit()}>{t("correct_save")}</button>
        <button type="button" className={plainButton} disabled={busy} onClick={onDone}>{t("cancel")}</button>
        <StatusLine status={status} t={t} />
      </div>
    </div>
  );
}
