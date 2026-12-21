// Project Joy Accounting, Financial Overview and reports (Order 35.5): the browser-safe model. Nothing is
// calculated twice: the overview is put together from the very answers the Income, Expenses and Charity
// pages show (their summaries are reused as they are), plus the credit movements and the completeness
// counts. The rules kept here: a cost, the money paid for it and a top-up are three things and are never
// added; estimates stay apart; currencies stay apart unless a documented conversion exists; a figure that
// is not known is named as unavailable, never shown as zero; and the result always says what it is made of.
import { z } from "zod";
import { charityDifference, type CharityData } from "./charity";
import { monthEnd, overdueStatements, providerLines, summarizeExpenses, type ExpensesData, type ProviderLine } from "./expenses";
import {
  DATE_TEXT, INCOME_PERIODS, addAmounts, connectionState, fromUnits, isDateText, isIncomePeriod, summarizeIncome, toUnits,
  type IncomeData, type IncomePeriod,
} from "./income";
import type { AccountingRights, AccountingTax } from "./model";

// ---- Credits ----
export interface CreditRow { type: string; bucket: string; direction: 1 | -1; credits: number; count: number }
export interface CreditBalances { bonus: number; purchased: number; reserved: number; wallets: number; at: string }
export interface CreditData { rows: CreditRow[]; missingMonths: string[]; computedAt: string | null; balances: CreditBalances }
export const CREDIT_GROUPS = ["purchased", "gifted", "bonus", "returned", "adjusted", "used", "donated", "expired", "other"] as const;
export type CreditGroup = (typeof CREDIT_GROUPS)[number];
const GROUP_OF: Record<string, CreditGroup> = {
  purchase: "purchased", gift_redemption: "gifted", promotional_bonus: "bonus", cashback: "bonus", subscription_grant: "bonus",
  refund: "returned", manual_adjustment: "adjusted", order_charge: "used", order_reservation: "used", storage_extension: "used",
  charity_donation: "donated", expiration: "expired",
};
/** Credits of one group in the period, split by the bucket the wallet system recorded — nothing else is told apart. */
export interface CreditLine { group: CreditGroup; added: number; taken: number; purchasedBucket: number; bonusBucket: number; count: number }
export function creditLines(rows: CreditRow[]): CreditLine[] {
  const out = new Map<CreditGroup, CreditLine>();
  for (const row of rows) {
    const group = GROUP_OF[row.type] ?? "other";
    const line = out.get(group) ?? { group, added: 0, taken: 0, purchasedBucket: 0, bonusBucket: 0, count: 0 };
    if (row.direction === 1) line.added += row.credits; else line.taken += row.credits;
    const signed = row.direction * row.credits;
    if (row.bucket === "purchased") line.purchasedBucket += signed;
    else if (row.bucket === "bonus") line.bonusBucket += signed;
    line.count += row.count;
    out.set(group, line);
  }
  return CREDIT_GROUPS.flatMap((g) => { const line = out.get(g); return line ? [line] : []; });
}

// ---- What the server returns ----
export interface UndocumentedCounts { income: number | null; expenses: number | null; statements: number | null; payments: number | null; charity: number | null }
/** Which parts the person may see. A part that is not allowed is absent, and the page says so. */
export interface FinancialScope { income: boolean; expenses: boolean; charity: boolean; credits: boolean; documents: boolean; exportReports: boolean }
export interface FinancialsData {
  rights: AccountingRights; scope: FinancialScope;
  period: IncomePeriod; from: string; to: string; today: string; timeZone: string; reportingCurrency: string;
  fiscalYearStartMonth: number | null; tax: AccountingTax; preparedAt: string;
  income: IncomeData | null; expenses: ExpensesData | null; charity: CharityData | null; credits: CreditData | null;
  undocumented: UndocumentedCounts | null;
  previous: { from: string; to: string; income: IncomeData | null; expenses: ExpensesData | null } | null;
}

// ---- The equivalent previous period ----
const dayText = (d: Date): string => d.toISOString().slice(0, 10);
const shiftDays = (text: string, days: number): string => { const d = new Date(`${text}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return dayText(d); };
const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
/**
 * The period of the same kind just before: whole months go back by as many months, anything else by as
 * many days. Null when the dates are not usable.
 */
export function previousRange(from: string, to: string): { from: string; to: string } | null {
  if (!isDateText(from) || !isDateText(to) || from > to) return null;
  if (from.endsWith("-01") && monthEnd(`${to.slice(0, 7)}-01`) === to) {
    const months = (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1;
    const start = new Date(Date.UTC(Number(from.slice(0, 4)), Number(from.slice(5, 7)) - 1 - months, 1));
    return { from: dayText(start), to: shiftDays(from, -1) };
  }
  const length = daysBetween(from, to) + 1;
  return { from: shiftDays(from, -length), to: shiftDays(from, -1) };
}

// ---- Consolidation into the reporting currency ----
interface ConvertibleRow { currency: string | null; amount: string | null; count: number; unknown: number; reporting: string | null; converted: number }
/** `missing`: records with a known amount in another currency and no documented conversion. */
export interface Consolidated { amount: string | null; missing: number; unknown: number; currencies: string[] }
export function consolidate(rows: ConvertibleRow[], reportingCurrency: string): Consolidated {
  let amount: string | null = null;
  let missing = 0;
  let unknown = 0;
  const currencies = new Set<string>();
  for (const row of rows) {
    unknown += row.unknown;
    if (row.currency === null) continue;
    if (row.currency === reportingCurrency) { amount = addAmounts(amount, row.amount); continue; }
    amount = addAmounts(amount, row.reporting);
    const left = row.count - row.unknown - row.converted;
    if (left > 0) { missing += left; currencies.add(row.currency); }
  }
  return { amount, missing, unknown, currencies: [...currencies].sort() };
}

// ---- The overview ----
const u = (text: string | null): bigint => toUnits(text) ?? 0n;
export interface Amount { amount: string | null; count: number; unknown: number }
const ZERO: Amount = { amount: null, count: 0, unknown: 0 };
/** Why a result is not the whole picture. */
export type ResultGap =
  | "no_income_access" | "no_expense_access" | "no_charity_access" | "totals_not_ready" | "unknown_amounts" | "unconfirmed_income"
  | "provider_unconfirmed" | "provider_missing" | "provider_partial" | "provider_unknown_ops" | "estimates_apart" | "sources_locked";
export interface OverviewResult { state: "full" | "partial" | "unavailable"; amount: string | null; gaps: ResultGap[] }
export interface OverviewCurrency {
  currency: string;
  income: Amount; refunds: Amount; fees: Amount;
  /** Expenses recorded from documents by hand. */
  expenses: Amount;
  /** Provider consumption: confirmed by statements, stated by the providers, and estimated — three separate figures. */
  providerConfirmed: string | null; providerReported: string | null; providerEstimated: string | null;
  payments: Amount; topups: string | null; unpaid: string | null; charityTransfers: Amount;
  tax: { amount: string | null; count: number };
  result: OverviewResult;
}
export interface OverviewView {
  currencies: OverviewCurrency[];
  providers: ProviderLine[];
  /** Totals in the reporting currency where documented conversions allow; `missing` says what is left out. */
  consolidated: { income: Consolidated; refunds: Consolidated; fees: Consolidated; expenses: Consolidated; payments: Consolidated; charity: Consolidated } | null;
  gaps: ResultGap[];
}
const emptyCurrency = (currency: string): OverviewCurrency => ({
  currency, income: ZERO, refunds: ZERO, fees: ZERO, expenses: ZERO, providerConfirmed: null, providerReported: null, providerEstimated: null,
  payments: ZERO, topups: null, unpaid: null, charityTransfers: ZERO, tax: { amount: null, count: 0 },
  result: { state: "unavailable", amount: null, gaps: [] },
});

type OverviewInput = Pick<FinancialsData, "scope" | "income" | "expenses" | "charity" | "reportingCurrency">;
/**
 * The overview, one block per currency. The result is a management figure on confirmed records:
 * confirmed income − refunds − payment fees − recorded expenses − provider consumption (the statement where
 * one is confirmed, otherwise the provider's own figures) − actual charity bank transfers. Estimated costs,
 * money paid and top-ups are shown and never deducted: a top-up pays for the consumption, and a payment
 * settles an expense that is already counted. It is not a taxable profit.
 */
export function buildOverview(data: OverviewInput): OverviewView {
  const byCurrency = new Map<string, OverviewCurrency>();
  const get = (currency: string): OverviewCurrency => {
    let c = byCurrency.get(currency);
    if (!c) { c = emptyCurrency(currency); byCurrency.set(currency, c); }
    return c;
  };
  const gaps = new Set<ResultGap>();
  if (!data.scope.income) gaps.add("no_income_access");
  if (!data.scope.expenses) gaps.add("no_expense_access");
  if (!data.scope.charity) gaps.add("no_charity_access");
  let providers: ProviderLine[] = [];
  let feesFromIncome = false;
  if (data.income) {
    if (!data.income.ready) gaps.add("totals_not_ready");
    if (data.income.connections.some((c) => connectionState(c, data.income?.importsEnabled ?? false) !== "recording")) gaps.add("sources_locked");
    for (const s of summarizeIncome(data.income)) {
      const c = get(s.currency);
      c.income = s.income; c.refunds = s.refunds; c.fees = s.fees; c.tax = s.tax;
      feesFromIncome = true;
      if (s.unconfirmed.count > 0) gaps.add("unconfirmed_income");
      if (s.income.unknown + s.refunds.unknown + s.fees.unknown > 0) gaps.add("unknown_amounts");
    }
  }
  if (data.expenses) {
    if (!data.expenses.ready) gaps.add("totals_not_ready");
    for (const s of summarizeExpenses(data.expenses)) {
      const c = get(s.currency);
      c.expenses = s.expenses; c.payments = s.payments;
      // A fee is one record for Income and Expenses alike: it is taken once, from whichever side was read.
      if (!feesFromIncome) c.fees = s.fees;
      if (s.outstanding.amount !== null) c.unpaid = addAmounts(c.unpaid, s.outstanding.amount);
      if (s.expenses.unknown + s.payments.unknown > 0) gaps.add("unknown_amounts");
    }
    providers = providerLines(data.expenses);
    for (const line of providers) {
      const own = line.account.currency;
      for (const x of line.confirmed) { const c = get(x.currency); c.providerConfirmed = addAmounts(c.providerConfirmed, x.amount); }
      if (line.reported !== null) { const c = get(own); c.providerReported = addAmounts(c.providerReported, line.reported); gaps.add("provider_unconfirmed"); }
      if (line.estimated !== null) { const c = get(own); c.providerEstimated = addAmounts(c.providerEstimated, line.estimated); gaps.add("estimates_apart"); }
      for (const x of line.topups) { if (x.amount !== null) { const c = get(x.currency); c.topups = addAmounts(c.topups, x.amount); } }
      for (const x of line.unpaid) { const c = get(x.currency); c.unpaid = addAmounts(c.unpaid, x.amount); }
      if (line.missingMonths.length > 0 || line.missingDays.length > 0) gaps.add("provider_missing");
      if (line.excluded.length > 0) gaps.add("provider_partial");
      if (line.unknownOps > 0 || line.otherCurrency > 0) gaps.add("provider_unknown_ops");
    }
    if (data.expenses.providerTotalsMore) gaps.add("provider_partial");
  }
  if (data.charity) {
    for (const t of data.charity.transfers) {
      const c = get(t.currency);
      c.charityTransfers = { amount: t.amount, count: t.count, unknown: t.unknown };
      if (t.unknown > 0) gaps.add("unknown_amounts");
    }
  }
  const all = [...gaps];
  const blocking = all.includes("no_income_access") || all.includes("no_expense_access") || all.includes("totals_not_ready");
  for (const c of byCurrency.values()) {
    if (c.currency === "") continue;
    const anything = c.income.count + c.refunds.count + c.fees.count + c.expenses.count + c.charityTransfers.count > 0
      || c.providerConfirmed !== null || c.providerReported !== null;
    if (blocking || !anything) { c.result = { state: "unavailable", amount: null, gaps: all }; continue; }
    const amount = u(c.income.amount) - u(c.refunds.amount) - u(c.fees.amount) - u(c.expenses.amount)
      - u(c.providerConfirmed) - u(c.providerReported) - u(c.charityTransfers.amount);
    c.result = { state: all.length === 0 ? "full" : "partial", amount: fromUnits(amount), gaps: all };
  }
  const rc = data.reportingCurrency;
  const confirmedOf = <T extends { confirmed: boolean; nature: string }>(rows: T[], nature: string): T[] => rows.filter((r) => r.confirmed && r.nature === nature);
  const providerSources = new Set((data.expenses?.sources ?? []).filter((s) => s.providerAccountId).map((s) => s.id));
  const consolidated = data.income || data.expenses || data.charity ? {
    income: consolidate(confirmedOf(data.income?.rows ?? [], "monetary_income"), rc),
    refunds: consolidate(confirmedOf(data.income?.rows ?? [], "customer_refund"), rc),
    fees: consolidate(data.income ? confirmedOf(data.income.rows, "payment_fee") : confirmedOf(data.expenses?.rows ?? [], "payment_fee"), rc),
    expenses: consolidate(confirmedOf(data.expenses?.rows ?? [], "document_confirmed_expense").filter((r) => !(r.sourceId && providerSources.has(r.sourceId))), rc),
    payments: consolidate(confirmedOf(data.expenses?.rows ?? [], "monetary_payment"), rc),
    charity: consolidate(data.charity?.transfers ?? [], rc),
  } : null;
  return { currencies: [...byCurrency.values()].sort((a, b) => a.currency.localeCompare(b.currency)), providers, consolidated, gaps: all };
}

// ---- Comparison with the previous period ----
export interface ComparisonLine { key: "income" | "refunds" | "fees" | "expenses" | "provider" | "payments"; currency: string; now: string | null; before: string | null; change: string | null }
/** Line by line and currency by currency; a change exists only where both periods have a known figure. */
export function compareOverview(now: OverviewView, before: OverviewView): ComparisonLine[] {
  const out: ComparisonLine[] = [];
  const prev = new Map(before.currencies.map((c) => [c.currency, c] as const));
  const names = new Set([...now.currencies.map((c) => c.currency), ...before.currencies.map((c) => c.currency)]);
  const provider = (c: OverviewCurrency | undefined): string | null => (c ? addAmounts(c.providerConfirmed, c.providerReported) : null);
  for (const currency of [...names].sort()) {
    if (currency === "") continue;
    const a = now.currencies.find((c) => c.currency === currency);
    const b = prev.get(currency);
    const line = (key: ComparisonLine["key"], x: string | null, y: string | null) => {
      if (x === null && y === null) return;
      out.push({ key, currency, now: x, before: y, change: x !== null && y !== null ? fromUnits(u(x) - u(y)) : null });
    };
    line("income", a?.income.amount ?? null, b?.income.amount ?? null);
    line("refunds", a?.refunds.amount ?? null, b?.refunds.amount ?? null);
    line("fees", a?.fees.amount ?? null, b?.fees.amount ?? null);
    line("expenses", a?.expenses.amount ?? null, b?.expenses.amount ?? null);
    line("provider", provider(a), provider(b));
    line("payments", a?.payments.amount ?? null, b?.payments.amount ?? null);
  }
  return out;
}

// ---- Completeness ----
export const INDICATORS = [
  "undocumented", "provider_unconfirmed", "reconciliations_missing", "statements_unconfigured", "unpaid", "overdue", "charity_differences", "conversions_missing", "integrations",
] as const;
export type IndicatorKey = (typeof INDICATORS)[number];
/** `count` null = the person may not see what the indicator is counted from. */
export interface Indicator { key: IndicatorKey; count: number | null }
export function completeness(data: Pick<FinancialsData, "scope" | "income" | "expenses" | "charity" | "credits" | "undocumented" | "today" | "reportingCurrency">, view: OverviewView): Indicator[] {
  const und = data.undocumented;
  const undocumented = und ? [und.income, und.expenses, und.statements, und.payments, und.charity].reduce<number>((sum, n) => sum + (n ?? 0), 0) : null;
  let unconfirmed: number | null = null;
  let missing: number | null = null;
  let unpaid: number | null = null;
  let unconfigured: number | null = null;
  let overdue: number | null = null;
  if (data.expenses) {
    unconfirmed = 0; missing = 0; unconfigured = 0;
    for (const line of view.providers) {
      // A statement can be missing only where one is required. An account nobody decided about is named apart.
      if (line.account.statement === null) { unconfigured += 1; continue; }
      if (line.account.statement === "not_applicable") continue;
      for (const m of line.months) {
        if (!m.whole) continue;
        if (m.basis === "provider" && (m.reported !== null || m.estimated !== null)) unconfirmed += 1;
        // A month that has ended and has no confirmed statement is not reconciled.
        if (m.basis !== "statement" && m.to < data.today) missing += 1;
      }
    }
    unpaid = data.expenses.outstanding.reduce((sum, o) => sum + o.count, 0) + view.providers.reduce((sum, l) => sum + l.unpaid.length, 0);
    // A part of the unpaid ones: those with a recorded deadline that has passed.
    overdue = data.expenses.overdue.reduce((sum, o) => sum + o.count, 0) + overdueStatements(data.expenses).length;
  }
  let charity: number | null = null;
  if (data.charity) {
    const a = data.charity.attention;
    const d = charityDifference(data.charity.state, data.charity.lifetime);
    charity = a.affected + a.confirmedWithoutTransfer + a.transferWithoutConfirmation
      + (d.difference === null || toUnits(d.difference) !== 0n ? 1 : 0) + d.otherCurrencies.length;
  }
  const c = view.consolidated;
  const conversions = c ? c.income.missing + c.refunds.missing + c.fees.missing + c.expenses.missing + c.payments.missing + c.charity.missing
    + view.providers.filter((l) => l.account.currency !== data.reportingCurrency && (l.reported !== null || l.estimated !== null)).length : null;
  let integrations: number | null = null;
  if (data.income || data.expenses || data.credits) {
    integrations = 0;
    if (data.income) {
      integrations += data.income.connections.filter((x) => connectionState(x, data.income?.importsEnabled ?? false) !== "recording").length;
      if (!data.income.ready) integrations += 1;
    }
    if (data.expenses) integrations += view.providers.filter((l) => l.missingMonths.length > 0 || l.missingDays.length > 0).length;
    if (data.credits) integrations += data.credits.missingMonths.length > 0 ? 1 : 0;
  }
  return [
    { key: "undocumented", count: undocumented }, { key: "provider_unconfirmed", count: unconfirmed },
    { key: "reconciliations_missing", count: missing }, { key: "statements_unconfigured", count: unconfigured },
    { key: "unpaid", count: unpaid }, { key: "overdue", count: overdue }, { key: "charity_differences", count: charity },
    { key: "conversions_missing", count: conversions }, { key: "integrations", count: integrations },
  ];
}

// ---- Reports ----
export const REPORT_KINDS = [
  "overview", "income", "expenses", "movements", "providers", "reconciliations", "departments", "credits", "charity", "documents",
] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];
export const isReportKind = (value: unknown): value is ReportKind => typeof value === "string" && (REPORT_KINDS as readonly string[]).includes(value);
export const REPORT_FORMATS = ["csv", "xlsx", "pdf"] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];
/** Which parts a report is made of; a report is offered only to a person who may see at least one of them. */
export const REPORT_NEEDS: Record<ReportKind, (keyof Omit<FinancialScope, "exportReports">)[]> = {
  overview: ["income", "expenses", "charity", "credits"], income: ["income"], expenses: ["expenses"], movements: ["income", "expenses", "charity"],
  providers: ["expenses"], reconciliations: ["expenses"], departments: ["expenses"], credits: ["credits"], charity: ["charity"],
  documents: ["documents"],
};
export const reportOpen = (scope: FinancialScope, kind: ReportKind): boolean => REPORT_NEEDS[kind].some((part) => scope[part]);
/** Single records a report can carry when the person asks for them and may see them. */
export const DETAIL_KINDS = ["income", "expenses", "topups", "charity"] as const;
export type DetailKind = (typeof DETAIL_KINDS)[number];
export const REPORT_DETAILS: Partial<Record<ReportKind, DetailKind[]>> = {
  income: ["income"], expenses: ["expenses"], movements: ["income", "expenses", "topups", "charity"], providers: ["topups"], charity: ["charity"],
};
/** The most single records one export carries. A larger export is refused, never cut short. */
export const EXPORT_MAX_ROWS = 50_000;
export const EXPORT_PAGE = 100;

/** A prepared report: plain texts only, so every format is written from the same content. */
export interface ReportTable { title: string; columns: string[]; numeric: boolean[]; rows: string[][] }
export interface ReportDoc { title: string; meta: [string, string][]; notes: string[]; tables: ReportTable[] }

// ---- Input ----
const dateText = z.string().regex(DATE_TEXT);
export const financialsQuerySchema = z.object({
  period: z.enum(INCOME_PERIODS), from: dateText.nullable(), to: dateText.nullable(), compare: z.boolean(),
  purpose: z.enum(["overview", "report"]),
});
export type FinancialsQuery = z.infer<typeof financialsQuerySchema>;
export const creditConsolidateSchema = z.object({ months: z.array(z.string().regex(/^\d{4}-\d{2}-01$/)).min(1).max(24) });
export const exportStartSchema = z.object({
  kind: z.enum(REPORT_KINDS), format: z.enum(REPORT_FORMATS), period: z.enum(INCOME_PERIODS), from: dateText, to: dateText, details: z.boolean(),
});
export type ExportStart = z.infer<typeof exportStartSchema>;
export const exportDetailsSchema = z.object({
  detail: z.enum(DETAIL_KINDS), from: dateText, to: dateText,
  before: z.object({ at: z.string().min(10).max(40), id: z.string().uuid() }).nullable(),
});
export type ExportDetailsQuery = z.infer<typeof exportDetailsSchema>;

// ---- Documented conversions ----
export interface ConversionEntry { currency: string; rate: string; rateDate: string; rateSource: string; amount: string }
export interface ConversionHistoryRow {
  id: string; isVoid: boolean; currency: string | null; rate: string | null; rateDate: string | null; rateSource: string | null;
  amount: string | null; reason: string | null; createdAt: string; createdBy: string | null;
}
export interface ConversionData {
  reportingCurrency: string; amount: string | null; currency: string | null; inForce: boolean; current: ConversionEntry | null;
  history: ConversionHistoryRow[]; canEnter: boolean; canCorrect: boolean;
}
export const RATE_TEXT = /^\d{1,9}(\.\d{1,10})?$/;
export const conversionSchema = z.object({
  recordId: z.string().uuid(), action: z.enum(["set", "cancel"]),
  rate: z.string().regex(RATE_TEXT).nullable(), rateDate: dateText.nullable(), rateSource: z.string().trim().min(1).max(200).nullable(),
  reason: z.string().trim().max(500).nullable(),
});
export type ConversionInput = z.infer<typeof conversionSchema>;
/** The original amount times the rate, rounded half up to two decimals — the same rule the database applies. */
export function convertedAmount(amount: string, rate: string): string | null {
  const a = /^(\d+)(?:\.(\d+))?$/.exec(amount.trim());
  const r = /^(\d+)(?:\.(\d+))?$/.exec(rate.trim());
  if (!a || !r) return null;
  const scale = (a[2] ?? "").length + (r[2] ?? "").length;
  const product = BigInt(`${a[1] ?? "0"}${a[2] ?? ""}`) * BigInt(`${r[1] ?? "0"}${r[2] ?? ""}`);
  if (product === 0n) return null;
  const cents = scale <= 2 ? product * 10n ** BigInt(2 - scale) : (product + 5n * 10n ** BigInt(scale - 3)) / 10n ** BigInt(scale - 2);
  const whole = cents / 100n;
  return `${whole.toString()}.${(cents % 100n).toString().padStart(2, "0")}`;
}

// ---- Page address ----
export interface OverviewSearch { period?: IncomePeriod; from?: string; to?: string; cmp?: boolean }
export type OverviewPatch = { period?: IncomePeriod | null; from?: string | null; to?: string | null; cmp?: boolean | null };
export function overviewSearch(raw: Record<string, unknown>): OverviewSearch {
  const out: OverviewSearch = {};
  const period = raw["period"];
  if (isIncomePeriod(period) && period !== "month") out.period = period;
  if (out.period === "custom") {
    if (isDateText(raw["from"])) out.from = raw["from"];
    if (isDateText(raw["to"])) out.to = raw["to"];
  }
  if (raw["cmp"] === true || raw["cmp"] === "true" || raw["cmp"] === 1) out.cmp = true;
  return out;
}
export const mergeOverviewSearch = (prev: OverviewSearch, patch: OverviewPatch): OverviewSearch =>
  overviewSearch({ ...prev, ...patch } as Record<string, unknown>);
export interface ReportsSearch extends OverviewSearch { kind?: ReportKind; details?: boolean }
export type ReportsPatch = OverviewPatch & { kind?: ReportKind | null; details?: boolean | null };
export function reportsSearch(raw: Record<string, unknown>): ReportsSearch {
  const out: ReportsSearch = overviewSearch(raw);
  delete out.cmp;
  const kind = raw["kind"];
  if (isReportKind(kind) && kind !== "overview") out.kind = kind;
  if (raw["details"] === true || raw["details"] === "true" || raw["details"] === 1) out.details = true;
  return out;
}
export const mergeReportsSearch = (prev: ReportsSearch, patch: ReportsPatch): ReportsSearch =>
  reportsSearch({ ...prev, ...patch } as Record<string, unknown>);
