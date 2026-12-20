// Accounting: putting a report together (Order 35.5). Every figure comes from the same functions the
// Accounting pages use (summarizeIncome, summarizeExpenses, providerLines, buildOverview, …): a report has
// no calculation of its own, so it cannot disagree with the screens. A report holds plain texts only.
import {
  charityDifference, type CharityData, type TransferRecord,
} from "@/lib/accounting/charity";
import {
  expenseBreakdown, expenseKind, summarizeExpenses, type ExpenseRecord, type ExpensesData, type TopupRecord,
} from "@/lib/accounting/expenses";
import {
  INCOME_AVAILABILITY, breakdownOf, connectionState, summarizeIncome, type IncomeData, type IncomeRecord, type Money,
} from "@/lib/accounting/income";
import {
  buildOverview, completeness, creditLines, type FinancialsData, type OverviewView, type ReportDoc, type ReportKind, type ReportTable,
} from "@/lib/accounting/overview";
import type { Lang } from "@/lib/i18n/types";

import { bucketLabel } from "./income";
import { dayOf, when } from "./income-records";
import type { Tr } from "./shared";

export interface ReportContext { t: Tr; lang: Lang }
const table = (title: string, columns: string[], numeric: boolean[], rows: string[][]): ReportTable => ({ title, columns, numeric, rows });
const moneyText = (m: Money, t: Tr): string => (m.count === 0 ? "" : m.amount ?? t("amount_unknown"));
const text = (v: string | null | undefined): string => v ?? "";

function header(kind: ReportKind, data: FinancialsData, view: OverviewView, { t, lang }: ReportContext): Pick<ReportDoc, "title" | "meta" | "notes"> {
  const parts = [data.scope.income && t("sec_income"), data.scope.expenses && t("sec_expenses"), data.scope.charity && t("sec_charity"),
    data.scope.credits && t("ov_credits"), data.scope.documents && t("sec_documents")].filter((x): x is string => typeof x === "string");
  const tax = data.tax;
  const meta: [string, string][] = [
    [t("rep_period"), `${data.from} — ${data.to} (${t(`period_${data.period}`)})`],
    [t("period_zone"), data.timeZone],
    [t("reporting_currency"), data.reportingCurrency],
    [t("rep_prepared"), when(data.preparedAt, lang, data.timeZone)],
    [t("rep_coverage"), parts.join(", ")],
    [t("rep_status"), view.gaps.length === 0 ? t("rep_status_full") : t("rep_status_partial")],
  ];
  if (tax.country || tax.vatStatus || tax.vatNumber || tax.taxNumber) {
    meta.push([t("rep_tax_settings"), [tax.country, tax.vatStatus ? t(`vat_${tax.vatStatus}`) : null, tax.vatNumber, tax.taxNumber].filter(Boolean).join(" · ")]);
  }
  const notes = [t("rep_not_statutory")];
  const full = data.scope.income && data.scope.expenses && data.scope.charity;
  if (!full) notes.push(t("rep_limited_scope"));
  for (const gap of view.gaps) notes.push(`${t("rep_gap")}: ${t(`gap_${gap}`)}`);
  return { title: `${t("title")} — ${t(`rep_kind_${kind}`)}`, meta, notes };
}

function overviewTables(data: FinancialsData, view: OverviewView, t: Tr): ReportTable[] {
  const rows: string[][] = [];
  for (const c of view.currencies) {
    const cur = c.currency || t("currency_unknown");
    const add = (label: string, amount: string | null, n = "") => { if (amount !== null && amount !== "") rows.push([label, cur, amount, n]); };
    add(t("ov_income"), moneyText(c.income, t), String(c.income.count));
    add(t("line_refunds"), moneyText(c.refunds, t), String(c.refunds.count));
    add(t("line_fees"), moneyText(c.fees, t), String(c.fees.count));
    add(t("ov_expenses"), moneyText(c.expenses, t), String(c.expenses.count));
    add(t("ov_provider_confirmed"), c.providerConfirmed);
    add(t("ov_provider_reported"), c.providerReported);
    add(t("ov_provider_estimated"), c.providerEstimated);
    add(t("ov_payments"), moneyText(c.payments, t), String(c.payments.count));
    add(t("ov_topups"), c.topups);
    add(t("ov_unpaid"), c.unpaid);
    add(t("ov_charity_transfers"), moneyText(c.charityTransfers, t), String(c.charityTransfers.count));
    if (c.tax.count > 0) add(t("ov_tax"), c.tax.amount, String(c.tax.count));
    rows.push([`${t("ov_result")} (${t(`ov_result_${c.result.state}`)})`, cur, c.result.amount ?? t("ov_unavailable"), ""]);
  }
  const out = [table(t("rep_kind_overview"), [t("col_what"), t("field_currency"), t("col_amount"), t("records_n")], [false, false, true, true], rows)];
  if (view.consolidated) {
    const c = view.consolidated;
    const line = (label: string, x: typeof c.income) => [label, x.amount ?? "", String(x.missing), x.currencies.join(", ")];
    out.push(table(`${t("ov_consolidated")} (${data.reportingCurrency})`, [t("col_what"), t("col_amount"), t("ov_not_converted"), t("field_currency")], [false, true, true, false], [
      line(t("ov_income"), c.income), line(t("line_refunds"), c.refunds), line(t("line_fees"), c.fees), line(t("ov_expenses"), c.expenses), line(t("ov_payments"), c.payments),
      line(t("ov_charity_transfers"), c.charity),
    ]));
  }
  out.push(completenessTable(data, view, t));
  return out;
}
function completenessTable(data: FinancialsData, view: OverviewView, t: Tr): ReportTable {
  return table(t("ov_completeness"), [t("col_what"), t("rep_count")], [false, true],
    completeness(data, view).map((i) => [t(`ind_${i.key}`), i.count === null ? t("ind_no_access") : String(i.count)]));
}

function incomeTables(d: IncomeData, t: Tr, lang: Lang): ReportTable[] {
  const rows: string[][] = [];
  for (const s of summarizeIncome(d)) {
    const cur = s.currency || t("currency_unknown");
    const add = (label: string, m: Money) => { if (m.count > 0) rows.push([label, cur, moneyText(m, t), String(m.count)]); };
    add(t("line_customer_payments"), s.customerPayments); add(t("line_credit_sales"), s.creditSales); add(t("line_other_payments"), s.otherPayments);
    add(t("line_subscription"), s.subscription); add(t("line_advertising"), s.advertising); add(t("line_other"), s.other);
    add(t("line_income_total"), s.income); add(t("line_unconfirmed"), s.unconfirmed); add(t("line_refunds"), s.refunds); add(t("line_fees"), s.fees);
    if (s.tax.count > 0) rows.push([t("line_tax"), cur, text(s.tax.amount), String(s.tax.count)]);
    rows.push([t("line_net"), cur, s.net.known ? s.net.amount : s.net.reason === "nothing" ? "" : t(`net_${s.net.reason}`), ""]);
    add(t("line_payouts"), s.payouts);
  }
  const cols = [t("col_what"), t("field_currency"), t("col_amount"), t("records_n")];
  const num = [false, false, true, true];
  const name = new Map<string, string>([...d.sources.map((s) => [s.id, s.name] as const), ...d.categories.map((c) => [c.id, c.name] as const)]);
  const lines = (by: "source" | "category" | "period") => breakdownOf(d, by).map((l) => {
    const [bucket = "", nature = ""] = l.key.split("|");
    const label = by === "period" ? `${bucketLabel(bucket, d.byDay, lang)} · ${t(`nature_${nature}`)}`
      : l.key ? name.get(l.key) ?? l.key : t(by === "source" ? "no_source" : "no_category");
    return [label, l.currency || t("currency_unknown"), moneyText(l.money, t), String(l.money.count)];
  });
  const sources = INCOME_AVAILABILITY.map((item) => {
    const state = item.kind === "connection" ? connectionState(item.connection ? d.connections.find((c) => c.key === item.connection) : undefined, d.importsEnabled) : null;
    return [t(`avail_${item.key}`), t(state === "recording" ? "conn_recording" : state === "error" ? "conn_error" : state === "locked" ? "conn_locked"
      : item.kind === "credits_only" ? "conn_credits_only" : "conn_none")];
  });
  return [
    table(t("sec_income"), cols, num, rows), table(`${t("sec_income")} — ${t("by_source")}`, cols, num, lines("source")),
    table(`${t("sec_income")} — ${t("by_category")}`, cols, num, lines("category")), table(`${t("sec_income")} — ${t("by_period")}`, cols, num, lines("period")),
    table(t("sources_title"), [t("col_what"), t("rep_state")], [false, false], sources),
  ];
}

function breakdownRows(d: ExpensesData, by: "category" | "department" | "source" | "period", t: Tr, lang: Lang): string[][] {
  return expenseBreakdown(d, by).map((l) => {
    const [bucket = "", nature = ""] = l.key.split("|");
    const account = l.key.startsWith("account:") ? d.accounts.find((a) => `account:${a.id}` === l.key) : undefined;
    const label = by === "period" ? `${bucketLabel(bucket, d.byDay, lang)} · ${t(`exp_nature_${nature}`)}`
      : account ? `${account.providerName} — ${account.serviceName}`
        : by === "source" ? (l.key ? d.sources.find((s) => s.id === l.key)?.name ?? l.key : t("no_source"))
          : by === "department" ? (l.key ? d.departments.find((x) => x.id === l.key)?.name ?? l.key : t("dept_none"))
            : l.key ? d.categories.find((c) => c.id === l.key)?.name ?? l.key : t("no_category");
    return [label, t(`exp_basis_${l.basis}`), l.currency || t("currency_unknown"), moneyText(l.money, t)];
  });
}
function expenseTables(d: ExpensesData, t: Tr, lang: Lang): ReportTable[] {
  const rows: string[][] = [];
  for (const s of summarizeExpenses(d)) {
    const cur = s.currency || t("currency_unknown");
    for (const line of s.byCategory) rows.push([line.categoryId ? d.categories.find((c) => c.id === line.categoryId)?.name ?? line.categoryId : t("no_category"), cur, moneyText(line.money, t), String(line.money.count)]);
    rows.push([t("exp_line_total"), cur, moneyText(s.expenses, t), String(s.expenses.count)]);
    if (s.outstanding.count > 0) rows.push([t("exp_line_unpaid"), cur, text(s.outstanding.amount), String(s.outstanding.count)]);
    if (s.fees.count > 0) rows.push([t("line_fees"), cur, moneyText(s.fees, t), String(s.fees.count)]);
    rows.push([t("exp_line_payments"), cur, moneyText(s.payments, t), String(s.payments.count)]);
  }
  const cols = [t("col_what"), t("rep_basis"), t("field_currency"), t("col_amount")];
  const num = [false, false, false, true];
  return [
    table(t("sec_expenses"), [t("col_what"), t("field_currency"), t("col_amount"), t("records_n")], [false, false, true, true], rows),
    table(`${t("sec_expenses")} — ${t("by_category")}`, cols, num, breakdownRows(d, "category", t, lang)),
    table(`${t("sec_expenses")} — ${t("by_source")}`, cols, num, breakdownRows(d, "source", t, lang)),
    table(`${t("sec_expenses")} — ${t("by_period")}`, cols, num, breakdownRows(d, "period", t, lang)),
  ];
}

function providerTables(d: ExpensesData, view: OverviewView, t: Tr, lang: Lang): ReportTable[] {
  const list = (items: { currency: string; amount: string | null }[]) => items.map((i) => `${i.amount ?? "?"} ${i.currency}`).join("; ");
  const name = (id: string | null, names: { id: string; name: string }[]) => (id ? names.find((x) => x.id === id)?.name ?? id : t("class_unassigned"));
  const span = (from: string, to: string) => (from.length > 10 ? `${when(from, lang, d.timeZone)} — ${when(to, lang, d.timeZone)}` : `${from} — ${to}`);
  const accounts = view.providers.map((l) => [
    `${l.account.providerName} — ${l.account.serviceName}`, t(`exp_billing_${l.account.billingMethod}`), l.account.currency, list(l.topups), list(l.confirmed),
    text(l.reported), text(l.estimated), list(l.unpaid),
    l.account.balance ? `${l.account.balance.amount} (${when(l.account.balance.at, lang, d.timeZone)})` : "",
  ]);
  const months = view.providers.flatMap((l) => l.months.map((m) => [
    `${l.account.providerName} — ${l.account.serviceName}`, m.from, m.to, t(`rep_basis_${m.basis}`),
    m.confirmed ? `${m.confirmed.amount} ${m.confirmed.currency}` : "", text(m.reported), text(m.estimated), l.account.currency,
    name(m.categoryId, d.categories), name(m.departmentId, d.departments),
  ]));
  const excluded = view.providers.flatMap((l) => l.excluded.map((x) => [
    `${l.account.providerName} — ${l.account.serviceName}`, t(`exp_excluded_${x.kind}`), span(x.from, x.to), text(x.amount), text(x.currency),
  ]));
  const missing = view.providers.flatMap((l) => [
    ...l.missingMonths.map((m) => [`${l.account.providerName} — ${l.account.serviceName}`, t("exp_months_missing"), m.slice(0, 7)]),
    ...l.missingDays.map((m) => [`${l.account.providerName} — ${l.account.serviceName}`, t("exp_days_missing"), `${m.from} — ${m.to}`]),
  ]);
  return [
    table(t("exp_prov_title"), [t("rep_account"), t("rep_billing"), t("field_currency"), t("exp_prov_topups"), t("exp_prov_confirmed"), t("exp_prov_reported"),
      t("exp_prov_estimated"), t("exp_prov_unpaid"), t("exp_prov_balance")], [false, false, false, false, false, true, true, false, false], accounts),
    table(t("rep_provider_months"), [t("rep_account"), t("date_from"), t("date_to"), t("rep_basis"), t("exp_prov_confirmed"), t("exp_prov_reported"),
      t("exp_prov_estimated"), t("field_currency"), t("exp_field_category"), t("exp_field_department")], [false, false, false, false, false, true, true, false, false, false], months),
    table(t("rep_excluded"), [t("rep_account"), t("col_what"), t("rep_covers"), t("col_amount"), t("field_currency")], [false, false, false, true, false], excluded),
    table(t("rep_not_consolidated"), [t("rep_account"), t("col_what"), t("rep_period")], [false, false, false], missing),
  ];
}
function reconciliationTable(d: ExpensesData, view: OverviewView, t: Tr): ReportTable {
  const rows = view.providers.flatMap((l) => l.months.map((m) => {
    const status = !m.whole ? t("rep_rec_partial") : m.basis === "statement" ? t("exp_status_confirmed") : m.basis === "missing" ? t("rep_rec_missing")
      : m.to < d.today ? t("exp_status_open") : t("rep_rec_running");
    return [`${l.account.providerName} — ${l.account.serviceName}`, m.month.slice(0, 7), status,
      m.confirmed ? `${m.confirmed.amount} ${m.confirmed.currency}` : "", text(m.reported), text(m.estimated), l.account.currency];
  }));
  return table(t("rep_kind_reconciliations"), [t("rep_account"), t("exp_rec_month"), t("rep_state"), t("exp_rec_statement"), t("exp_prov_reported"),
    t("exp_prov_estimated"), t("field_currency")], [false, false, false, false, true, true, false], rows);
}

function movementTable(data: FinancialsData, view: OverviewView, t: Tr): ReportTable {
  const rows: string[][] = [];
  for (const c of view.currencies) {
    const cur = c.currency || t("currency_unknown");
    const add = (label: string, direction: "in" | "out", amount: string | null, n: string) => { if (amount !== null && amount !== "") rows.push([label, t(`rep_money_${direction}`), cur, amount, n]); };
    if (data.scope.income) add(t("ov_income"), "in", moneyText(c.income, t), String(c.income.count));
    if (data.scope.income) add(t("line_refunds"), "out", moneyText(c.refunds, t), String(c.refunds.count));
    add(t("line_fees"), "out", moneyText(c.fees, t), String(c.fees.count));
    if (data.scope.expenses) add(t("ov_payments"), "out", moneyText(c.payments, t), String(c.payments.count));
    if (data.scope.expenses) add(t("ov_topups"), "out", c.topups, "");
    if (data.scope.charity) add(t("ov_charity_transfers"), "out", moneyText(c.charityTransfers, t), String(c.charityTransfers.count));
  }
  return table(t("rep_kind_movements"), [t("col_what"), t("rep_direction"), t("field_currency"), t("col_amount"), t("records_n")], [false, false, false, true, true], rows);
}

function creditTables(data: FinancialsData, t: Tr, lang: Lang): ReportTable[] {
  const c = data.credits;
  if (!c) return [];
  const b = c.balances;
  return [
    table(t("cr_movements"), [t("col_what"), t("cr_added"), t("cr_taken"), t("cr_bucket_purchased"), t("cr_bucket_bonus"), t("cr_transactions")],
      [false, true, true, true, true, true], creditLines(c.rows).map((l) => [t(`cr_group_${l.group}`), String(l.added), String(l.taken), String(l.purchasedBucket), String(l.bonusBucket), String(l.count)])),
    table(`${t("cr_balances")} (${b.at ? when(b.at, lang, data.timeZone) : ""})`, [t("col_what"), t("ch_credits")], [false, true], [
      [t("cr_balance_purchased"), String(b.purchased)], [t("cr_balance_bonus"), String(b.bonus)], [t("cr_balance_total"), String(b.purchased + b.bonus)],
      [t("cr_balance_reserved"), String(b.reserved)], [t("cr_wallets"), String(b.wallets)],
    ]),
    table(t("rep_not_consolidated"), [t("col_what")], [false], c.missingMonths.map((m) => [m.slice(0, 7)])),
  ];
}

function charityTables(d: CharityData, t: Tr): ReportTable[] {
  const s = d.state;
  const diff = charityDifference(s, d.lifetime);
  const all = s.confirmedCredits > 0 && s.awaitingCredits === 0;
  return [
    table(t("sec_charity"), [t("col_what"), t("ch_credits"), `${t("ch_equivalent")} (EUR)`], [false, true, true], [
      [t("ov_ch_donated_period"), String(d.donated.credits), d.donated.equivalent],
      [t("ov_ch_total"), String(s.totalCredits), s.totalEquivalent],
      [t("ov_ch_current"), String(s.currentCredits), s.currentEquivalent],
      [t("ov_ch_completed"), String(s.completedCredits), s.completedEquivalent],
      [t("ov_ch_awaiting"), String(s.awaitingCredits), t("ov_unavailable")],
      [t("ov_ch_confirmed"), String(s.confirmedCredits), all ? s.completedEquivalent : s.confirmedCredits === 0 ? "" : t("ov_unavailable")],
    ]),
    table(t("ov_charity_transfers"), [t("col_what"), t("field_currency"), t("col_amount"), t("records_n")], [false, false, true, true], [
      ...d.transfers.map((x) => [t("ov_ch_transfers_period"), x.currency, text(x.amount), String(x.count)]),
      ...d.lifetime.map((x) => [t("ov_ch_transfers_all"), x.currency, text(x.amount), String(x.count)]),
      [t("ov_ch_difference"), "EUR", diff.difference ?? t("ov_unavailable"), ""],
    ]),
    table(t("ov_ch_attention"), [t("col_what"), t("rep_count")], [false, true], [
      [t("ch_issue_confirmed_without_transfer"), String(d.attention.confirmedWithoutTransfer)],
      [t("ch_issue_transfer_without_confirmation"), String(d.attention.transferWithoutConfirmation)],
      [t("ch_issue_corrected_link"), String(d.attention.affected)],
    ]),
  ];
}

function documentTables(data: FinancialsData, view: OverviewView, t: Tr): ReportTable[] {
  const u = data.undocumented;
  const n = (v: number | null) => (v === null ? t("ind_no_access") : String(v));
  return [
    ...(u ? [table(t("ind_undocumented"), [t("col_what"), t("rep_count")], [false, true], [
      [t("rep_doc_income"), n(u.income)], [t("rep_doc_expenses"), n(u.expenses)], [t("rep_doc_statements"), n(u.statements)],
      [t("rep_doc_payments"), n(u.payments)], [t("rep_doc_charity"), n(u.charity)],
    ])] : []),
    completenessTable(data, view, t),
  ];
}

/** The report of one kind for the loaded period. Parts the person may not see are simply absent, and the header says so. */
export function buildReport(kind: ReportKind, data: FinancialsData, ctx: ReportContext): ReportDoc {
  const { t, lang } = ctx;
  const view = buildOverview(data);
  const tables: ReportTable[] = [];
  if (kind === "overview") tables.push(...overviewTables(data, view, t), ...creditTables(data, t, lang));
  if (kind === "income" && data.income) tables.push(...incomeTables(data.income, t, lang));
  if (kind === "expenses" && data.expenses) tables.push(...expenseTables(data.expenses, t, lang));
  if (kind === "movements") tables.push(movementTable(data, view, t));
  if (kind === "providers" && data.expenses) tables.push(...providerTables(data.expenses, view, t, lang));
  if (kind === "reconciliations" && data.expenses) tables.push(reconciliationTable(data.expenses, view, t));
  if (kind === "departments" && data.expenses) {
    tables.push(table(t("rep_kind_departments"), [t("exp_field_department"), t("rep_basis"), t("field_currency"), t("col_amount")], [false, false, false, true],
      breakdownRows(data.expenses, "department", t, lang)));
  }
  if (kind === "credits") tables.push(...creditTables(data, t, lang));
  if (kind === "charity" && data.charity) tables.push(...charityTables(data.charity, t));
  if (kind === "documents") tables.push(...documentTables(data, view, t));
  return { ...header(kind, data, view, ctx), tables: tables.filter((x) => x.rows.length > 0) };
}

// ---- Single records, only when the person asked for them and may see them ----
const state = (r: { isVoid: boolean; correctedBy: string | null }, t: Tr): string => (r.isVoid ? t("rec_cancellation") : r.correctedBy ? t("rep_rec_corrected") : t("rep_rec_in_force"));
export function incomeDetailTable(rows: IncomeRecord[], d: IncomeData, t: Tr): ReportTable {
  const name = new Map<string, string>([...d.sources.map((s) => [s.id, s.name] as const), ...d.categories.map((c) => [c.id, c.name] as const)]);
  return table(`${t("sec_income")} — ${t("details_title")}`,
    [t("field_date"), t("filter_type"), t("col_amount"), t("field_currency"), t("rec_tax"), t("field_source"), t("exp_field_category"), t("rec_reference"), t("filter_origin"), t("rep_state"), t("field_note")],
    [false, false, true, false, true, false, false, false, false, false, false],
    rows.map((r) => [dayOf(r.occurredAt, d.timeZone), t(`nature_${r.nature}`), text(r.amount), text(r.currency), text(r.taxAmount),
      r.sourceId ? name.get(r.sourceId) ?? r.sourceId : "", r.categoryId ? name.get(r.categoryId) ?? r.categoryId : "", text(r.sourceRef),
      t(r.origin === "manual" ? "origin_manual" : "origin_imported"), state(r, t), text(r.note)]));
}
export function expenseDetailTable(rows: ExpenseRecord[], d: ExpensesData, t: Tr): ReportTable {
  const pick = (id: string | null, names: { id: string; name: string }[]) => (id ? names.find((x) => x.id === id)?.name ?? id : "");
  return table(`${t("sec_expenses")} — ${t("details_title")}`,
    [t("field_date"), t("filter_type"), t("col_amount"), t("field_currency"), t("rep_paid"), t("field_source"), t("exp_field_category"), t("exp_field_department"), t("rec_reference"), t("rep_state"), t("field_note")],
    [false, false, true, false, true, false, false, false, false, false, false],
    rows.map((r) => [dayOf(r.occurredAt, d.timeZone), t(`rep_exp_kind_${expenseKind(r)}`), text(r.amount), text(r.currency), text(r.paid),
      pick(r.sourceId, d.sources), pick(r.categoryId, d.categories), pick(r.departmentId, d.departments), text(r.sourceRef), state(r, t), text(r.note)]));
}
export function topupDetailTable(rows: TopupRecord[], d: ExpensesData, t: Tr): ReportTable {
  const account = (id: string) => { const a = d.accounts.find((x) => x.id === id); return a ? `${a.providerName} — ${a.serviceName}` : id; };
  return table(`${t("exp_prov_topups")} — ${t("details_title")}`,
    [t("field_date"), t("rep_account"), t("col_amount"), t("field_currency"), t("rec_reference"), t("rep_receipt"), t("field_note")],
    [false, false, true, false, false, false, false],
    rows.map((r) => [dayOf(r.occurredAt, d.timeZone), account(r.accountId), text(r.amount), r.currency, text(r.transactionRef), text(r.receiptRef), text(r.note)]));
}
export function charityDetailTable(rows: TransferRecord[], d: CharityData, t: Tr): ReportTable {
  return table(`${t("ov_charity_transfers")} — ${t("details_title")}`,
    [t("field_date"), t("rep_foundation"), t("col_amount"), t("field_currency"), t("rec_reference"), t("rep_purpose"), t("rep_country"), t("rep_state"), t("field_note")],
    [false, false, true, false, false, false, false, false, false],
    rows.map((r) => [dayOf(r.occurredAt, d.timeZone), r.sourceId ? d.foundations.find((f) => f.id === r.sourceId)?.name ?? r.sourceId : "", text(r.amount),
      text(r.currency), text(r.sourceRef), text(r.details?.purpose), text(r.details?.country), state(r, t), text(r.note)]));
}
