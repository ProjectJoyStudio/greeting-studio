// Accounting: single expense records and provider top-ups (Order 35.2). Loaded only when the person
// asks, filtered and paged on the server. Top-ups are shown as Provider Finance recorded them: Accounting
// keeps no copy, so they are entered once and corrected where they were entered.
import { useState, type ReactNode } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { loadExpenseRecordsFn, loadProviderTopupsFn } from "@/lib/accounting/expenses.functions";
import {
  EXPENSE_NATURES, deadlinePassed, expenseCorrectable, expenseKind, isExpenseNature, paidAfterUse, unpaidOf,
  type ExpenseNature, type ExpenseRecord, type ExpensesData,
} from "@/lib/accounting/expenses";
import { hasAccounting, type AccountingRead } from "@/lib/accounting/model";
import type { Lang } from "@/lib/i18n/types";

import { recordTarget } from "@/lib/accounting/documents";

import { CorrectExpenseForm, DeadlineForm, PayForm } from "./expenses-forms";
import { ConversionLine } from "./conversion";
import { DocsScope, SupportingDocs } from "./record-docs";
import { dayOf, when } from "./income-records";
import { ACCOUNTING_KEY, Badge, Field, card, chip, heading, hint, plainButton, wide, type Tr } from "./shared";

type Cursor = { at: string; id: string } | null;
interface Page<T> { rows: T[]; more: boolean; timeZone: string }

/** One list loaded page by page; the next page starts after the last row shown. */
export function usePaged<T extends { id: string; occurredAt: string }>(key: readonly unknown[], enabled: boolean, load: (before: Cursor) => Promise<AccountingRead<Page<T>>>) {
  const q = useInfiniteQuery({
    queryKey: [...ACCOUNTING_KEY, ...key],
    queryFn: ({ pageParam }) => load(pageParam),
    initialPageParam: null as Cursor,
    getNextPageParam: (last): Cursor | undefined => {
      if (!last.ok || !last.data.more) return undefined;
      const tail = last.data.rows[last.data.rows.length - 1];
      return tail ? { at: tail.occurredAt, id: tail.id } : undefined;
    },
    enabled, staleTime: 0, retry: false,
  });
  const pages = q.data?.pages ?? [];
  const failed = pages.find((p) => !p.ok);
  const first = pages[0];
  return {
    q, rows: pages.flatMap((p) => (p.ok ? p.data.rows : [])), timeZone: first && first.ok ? first.data.timeZone : null,
    failure: q.isError || failed ? (failed && !failed.ok && failed.code === "forbidden" ? "forbidden" : "unavailable") : null,
  };
}

export function ListState<T>({ list, t, children }: { list: { q: { isPending: boolean; hasNextPage: boolean; isFetchingNextPage: boolean; refetch: () => unknown; fetchNextPage: () => unknown }; rows: T[]; failure: string | null }; t: Tr; children: (rows: T[]) => ReactNode }) {
  if (list.q.isPending) return <p className={hint}>{t("loading")}</p>;
  if (list.failure) {
    return (
      <div role="alert" className="text-sm text-destructive">
        <p>{t(list.failure)}</p>
        <button type="button" className={`${plainButton} mt-2`} onClick={() => void list.q.refetch()}>{t("retry")}</button>
      </div>
    );
  }
  if (list.rows.length === 0) return <p className={hint}>{t("details_none")}</p>;
  return (
    <>
      <ul className="space-y-2">{children(list.rows)}</ul>
      {list.q.hasNextPage && (
        <button type="button" className={plainButton} disabled={list.q.isFetchingNextPage} onClick={() => void list.q.fetchNextPage()}>
          {list.q.isFetchingNextPage ? t("loading") : t("load_more")}
        </button>
      )}
    </>
  );
}

function RecordCard({ record, data, timeZone, t, lang }: { record: ExpenseRecord; data: ExpensesData; timeZone: string; t: Tr; lang: Lang }) {
  const [form, setForm] = useState<"none" | "correct" | "pay" | "deadline">("none");
  const source = data.sources.find((s) => s.id === record.sourceId);
  const category = data.categories.find((c) => c.id === record.categoryId)?.name ?? null;
  const kind = expenseKind(record);
  const out = record.isVoid || record.correctedBy !== null;
  const unpaid = unpaidOf(record);
  const account = source?.providerAccountId ? data.accounts.find((a) => a.id === source.providerAccountId) : undefined;
  // A statement of a prepaid account is paid by its top-ups, so it has no payment of its own.
  const payable = unpaid !== null && record.currency !== null && (kind === "expense" || (kind === "statement" && account !== undefined && paidAfterUse(account.billingMethod)));
  const mayPay = payable && hasAccounting(data.rights, "edit_records");
  const mayCorrect = expenseCorrectable(record) && hasAccounting(data.rights, "correct_records");
  // A deadline belongs to what can still be paid; overdue needs a recorded deadline that has passed.
  const mayDeadline = payable && !out && hasAccounting(data.rights, kind === "statement" ? "confirm_reconciliations" : "edit_records");
  const overdue = payable && !out && deadlinePassed(record.dueDate, data.today);
  const editable = data.sources.filter((s) => (s.active && !s.automatic) || s.id === record.sourceId);
  const categories = data.categories.filter((c) => c.active || c.id === record.categoryId);
  // A deactivated department stays with the records that carry it.
  const departments = data.departments.filter((d) => d.active || d.id === record.departmentId);
  const department = record.departmentId ? data.departments.find((d) => d.id === record.departmentId)?.name ?? record.departmentId : null;
  return (
    <li className={`rounded-xl border border-border/60 bg-background/60 p-3 ${out ? "opacity-70" : ""}`}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
        <div className="min-w-0">
          <p className={`text-sm font-medium tabular-nums text-foreground ${out ? "line-through" : ""}`}>
            {record.amount !== null && record.currency ? `${record.amount} ${record.currency}` : t("amount_unknown")}
          </p>
          <p className={hint}>
            {kind === "statement" && record.periodStart ? `${record.periodStart.slice(0, 7)} · ` : `${when(record.occurredAt, lang, timeZone)} · `}
            {source?.name ?? t("no_source")}{category ? ` · ${category}` : ""}{department ? ` · ${department}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap justify-end gap-1">
          <Badge tone={kind === "payment" ? "good" : "muted"}>{t(`exp_kind_${kind}`)}</Badge>
          {payable && !out && <Badge tone="warn">{t("exp_unpaid")}: {unpaid} {record.currency}</Badge>}
          {overdue && <Badge tone="bad">{t("exp_overdue")}</Badge>}
          {kind === "expense" && !out && unpaid === null && <Badge tone="good">{t("exp_paid")}</Badge>}
          {record.isVoid && <Badge tone="warn">{t("rec_cancellation")}</Badge>}
          {!record.isVoid && record.correctsId && <Badge tone="warn">{t("rec_correction")}</Badge>}
          {record.correctedBy && <Badge tone="bad">{t("rec_corrected")}</Badge>}
        </div>
      </div>
      <dl className="mt-2 grid gap-x-4 gap-y-1 text-xs text-muted-foreground sm:grid-cols-2">
        {record.sourceRef && <div className="min-w-0 break-words"><dt className="inline">{t("rec_reference")}: </dt><dd className="inline text-foreground">{record.sourceRef}</dd></div>}
        {record.documentDate && <div><dt className="inline">{t("exp_document_date")}: </dt><dd className="inline text-foreground">{record.documentDate}</dd></div>}
        {record.dueDate && !out && <div><dt className="inline">{t("exp_due")}: </dt><dd className="inline text-foreground">{record.dueDate}</dd></div>}
        <div className="min-w-0 break-words"><dt className="inline">{t("rec_by")}: </dt><dd className="inline text-foreground">{record.createdBy ?? t("rec_system")} · {when(record.createdAt, lang, timeZone)}</dd></div>
        {record.reason && <div className="min-w-0 break-words sm:col-span-2"><dt className="inline">{t("rec_reason")}: </dt><dd className="inline text-foreground">{record.reason}</dd></div>}
        {record.note && <div className="min-w-0 break-words sm:col-span-2"><dd className="text-foreground">{record.note}</dd></div>}
      </dl>
      {!record.isVoid && record.correctedBy === null && (
        <ConversionLine recordId={record.id} amount={record.amount} currency={record.currency} reportingCurrency={data.reportingCurrency}
          today={data.today} timeZone={timeZone} t={t} lang={lang} />
      )}
      <SupportingDocs target={recordTarget(record.id)} rights={data.rights} sources={data.sources} t={t} defaults={{
        sourceId: record.sourceId ?? "", documentDate: record.documentDate ?? dayOf(record.occurredAt, timeZone), amount: record.amount ?? "",
        currency: record.currency ?? "", number: record.sourceRef ?? "",
        ...(kind === "statement" ? { docType: "provider_statement" } : {}),
      }} />
      {form === "none" && (mayPay || mayCorrect || mayDeadline) && (
        <div className="mt-2 flex flex-wrap gap-2">
          {mayPay && <button type="button" className={plainButton} onClick={() => setForm("pay")}>{t("exp_pay_open")}</button>}
          {mayDeadline && <button type="button" className={plainButton} onClick={() => setForm("deadline")}>{t(record.dueDate ? "exp_due_change" : "exp_due_open")}</button>}
          {mayCorrect && <button type="button" className={plainButton} onClick={() => setForm("correct")}>{t("correct_open")}</button>}
        </div>
      )}
      {form === "pay" && mayPay && unpaid !== null && record.currency && (
        <PayForm recordId={record.id} unpaid={unpaid} currency={record.currency} today={data.today} t={t} onDone={() => setForm("none")} />
      )}
      {form === "deadline" && mayDeadline && <DeadlineForm recordId={record.id} current={record.dueDate} t={t} onDone={() => setForm("none")} />}
      {form === "correct" && mayCorrect && (
        <CorrectExpenseForm t={t} lang={lang} sources={editable} categories={categories} departments={departments} onDone={() => setForm("none")} record={{
          id: record.id, kind, sourceId: record.sourceId, categoryId: record.categoryId, departmentId: record.departmentId, amount: record.amount, currency: record.currency,
          date: kind === "statement" ? record.documentDate ?? data.today : dayOf(record.occurredAt, timeZone), reference: record.sourceRef, note: record.note,
        }} />
      )}
    </li>
  );
}

export function ExpenseRecords({ data, t, lang }: { data: ExpensesData; t: Tr; lang: Lang }) {
  const loadRecords = useServerFn(loadExpenseRecordsFn);
  const loadTopups = useServerFn(loadProviderTopupsFn);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"records" | "topups">("records");
  const [nature, setNature] = useState<ExpenseNature | null>(null);
  const records = usePaged(["expense-records", data.from, data.to, nature, data.department], open && view === "records", (before) =>
    loadRecords({ data: { from: data.from, to: data.to, nature, sourceId: null, categoryId: null, department: data.department, before } }));
  const topups = usePaged(["provider-topups", data.from, data.to], open && view === "topups", (before) =>
    loadTopups({ data: { from: data.from, to: data.to, accountId: null, before } }));
  const accountName = (id: string) => {
    const a = data.accounts.find((x) => x.id === id);
    return a ? `${a.providerName} — ${a.serviceName}` : id;
  };
  return (
    <section className={`${card} space-y-3`}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
        <h2 className={heading}>{t("details_title")}</h2>
        <button type="button" className={plainButton} aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? t("details_hide") : t("details_show")}</button>
      </div>
      {open && (
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            {(["records", "topups"] as const).map((v) => <button key={v} type="button" aria-pressed={view === v} className={chip(view === v)} onClick={() => setView(v)}>{t(`exp_view_${v}`)}</button>)}
          </div>
          <p className={hint}>{data.from} — {data.to}</p>
          {view === "records" && (
            <>
              <div className="sm:max-w-xs">
                <Field label={t("filter_type")}>
                  <select className={wide} value={nature ?? ""} onChange={(e) => setNature(isExpenseNature(e.target.value) ? e.target.value : null)}>
                    <option value="">{t("filter_all")}</option>
                    {EXPENSE_NATURES.map((n) => <option key={n} value={n}>{t(`exp_nature_${n}`)}</option>)}
                  </select>
                </Field>
              </div>
              <ListState list={records} t={t}>
                {(rows) => (
                  <DocsScope targets={rows.map((r) => recordTarget(r.id))}>
                    {rows.map((r) => <RecordCard key={r.id} record={r} data={data} timeZone={records.timeZone ?? data.timeZone} t={t} lang={lang} />)}
                  </DocsScope>
                )}
              </ListState>
            </>
          )}
          {view === "topups" && (
            <>
              <p className={hint}>{t("exp_topups_note")}</p>
              <ListState list={topups} t={t}>
                {(rows) => (
                  <DocsScope targets={rows.map((r) => ({ kind: "provider_topup" as const, id: r.id, month: null }))}>
                    {rows.map((r) => (
                  <li key={r.id} className="rounded-xl border border-border/60 bg-background/60 p-3">
                    <p className="text-sm font-medium tabular-nums text-foreground">{r.amount ?? "?"} {r.currency}</p>
                    <p className={hint}>{when(r.occurredAt, lang, topups.timeZone ?? data.timeZone)} · {accountName(r.accountId)}</p>
                    <dl className="mt-2 grid gap-x-4 gap-y-1 text-xs text-muted-foreground sm:grid-cols-2">
                      {r.transactionRef && <div className="min-w-0 break-words"><dt className="inline">{t("rec_reference")}: </dt><dd className="inline text-foreground">{r.transactionRef}</dd></div>}
                      {r.receiptRef && <div className="min-w-0 break-words"><dt className="inline">{t("exp_receipt_ref")}: </dt><dd className="inline text-foreground">{r.receiptRef}</dd></div>}
                      <div className="min-w-0 break-words"><dt className="inline">{t("rec_by")}: </dt><dd className="inline text-foreground">{r.recordedBy ?? "—"} · {when(r.recordedAt, lang, topups.timeZone ?? data.timeZone)}</dd></div>
                      {r.note && <div className="min-w-0 break-words sm:col-span-2"><dd className="text-foreground">{r.note}</dd></div>}
                    </dl>
                    <SupportingDocs target={{ kind: "provider_topup", id: r.id, month: null }} rights={data.rights} sources={data.sources} t={t} defaults={{
                      docType: "topup_confirmation", documentDate: dayOf(r.occurredAt, topups.timeZone ?? data.timeZone), amount: r.amount ?? "",
                      currency: r.amount !== null ? r.currency : "", number: r.receiptRef ?? r.transactionRef ?? "",
                      sourceId: data.sources.find((s) => s.providerAccountId === r.accountId)?.id ?? "",
                    }} />
                  </li>
                    ))}
                  </DocsScope>
                )}
              </ListState>
            </>
          )}
        </>
      )}
    </section>
  );
}
