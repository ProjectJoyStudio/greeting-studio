// Project Joy Accounting, Expenses (Order 35.2): the browser-safe model. Provider accounts, balances,
// top-ups and consumption are read from Provider Finance; Accounting adds confirmed monthly statements,
// manual expenses and their payments. This file only arranges what the server returns. The rules it
// keeps: a cost and the money paid for it are never added together; a confirmed statement replaces the
// provider's figures and the estimates of its month, never joins them; currencies stay apart; unknown is
// never zero.
import { z } from "zod";
import { DATE_TEXT, INCOME_PERIODS, addAmounts, fromUnits, toUnits, type IncomePeriod, type Money } from "./income";
import type { AccountingRights } from "./model";

export const EXPENSE_NATURES = ["document_confirmed_expense", "monetary_payment", "payment_fee"] as const;
export type ExpenseNature = (typeof EXPENSE_NATURES)[number];
export const isExpenseNature = (value: unknown): value is ExpenseNature =>
  typeof value === "string" && (EXPENSE_NATURES as readonly string[]).includes(value);

// ---- What the server returns ----
export interface ExpenseRow {
  nature: ExpenseNature; sourceId: string | null; categoryId: string | null; departmentId: string | null; currency: string | null;
  confirmed: boolean; amount: string | null; count: number; unknown: number;
}
export interface ExpenseSeriesRow { bucket: string; nature: ExpenseNature; currency: string | null; confirmed: boolean; amount: string | null; count: number; unknown: number }
/** `automatic`: filled from Provider Finance or a payment connection, so no hand-made expense goes there. */
export interface ExpenseSource { id: string; sourceType: string; name: string; active: boolean; providerAccountId: string | null; automatic: boolean }
export interface ExpenseCategory { id: string; name: string; active: boolean }
export interface ExpenseDepartment { id: string; name: string; active: boolean }
/** Which records a summary covers: null = all, "none" = records without a department, else one department. */
export type DepartmentFilter = string | null;
export const NO_DEPARTMENT = "none";
export interface BalanceReading { amount: string; at: string; kind: string }
export interface ProviderAccount {
  id: string; providerName: string; serviceName: string; currency: string; billingMethod: string; monitoring: boolean;
  balance: BalanceReading | null;
}
export interface TopupTotal { accountId: string; currency: string; amount: string | null; count: number }
/** Consumption of one account between two moments, as Provider Finance holds it, in the account's currency. */
export interface ProviderUsage {
  summaries: string | null; summariesCount: number; summariesOther: number;
  reportedOps: string | null; estimatedOps: string | null; opsCount: number; unknownOps: number; otherOps: number;
}
export interface ProviderMonth extends ProviderUsage { accountId: string; month: string; currency: string; computedAt: string }
export interface StatementRef {
  id: string; accountId: string; month: string; amount: string | null; currency: string | null; reference: string | null;
  documentDate: string | null; paid: string | null;
}
export interface OutstandingTotal { currency: string; amount: string | null; count: number }
export interface ExpensesData {
  rights: AccountingRights;
  period: IncomePeriod; from: string; to: string; today: string; byDay: boolean; timeZone: string; reportingCurrency: string;
  ready: boolean; firstMonth: string; lastMonth: string;
  /** False when the period cuts a month: provider consumption exists by whole months only. */
  wholeMonths: boolean;
  rows: ExpenseRow[]; series: ExpenseSeriesRow[]; sources: ExpenseSource[]; categories: ExpenseCategory[];
  accounts: ProviderAccount[]; topups: TopupTotal[]; months: ProviderMonth[]; statements: StatementRef[]; outstanding: OutstandingTotal[];
  departments: ExpenseDepartment[];
  /** The department filter the figures were read with. Provider accounts carry no department. */
  department: DepartmentFilter;
}
export interface ExpenseRecord {
  id: string; nature: ExpenseNature; amount: string | null; currency: string | null; occurredAt: string; origin: string;
  sourceId: string | null; categoryId: string | null; sourceRef: string | null; note: string | null; reason: string | null;
  isVoid: boolean; correctsId: string | null; correctedBy: string | null; relatesTo: string | null;
  periodStart: string | null; documentDate: string | null; paid: string | null; createdAt: string; createdBy: string | null;
  departmentId: string | null;
}
export interface ExpenseRecordsPage { rows: ExpenseRecord[]; more: boolean; timeZone: string }
export interface TopupRecord {
  id: string; accountId: string; amount: string | null; currency: string; occurredAt: string; transactionRef: string | null;
  receiptRef: string | null; note: string | null; recordedAt: string; recordedBy: string | null;
}
export interface TopupsPage { rows: TopupRecord[]; more: boolean; timeZone: string }
export interface StatementInForce {
  id: string; amount: string | null; currency: string | null; reference: string | null; documentDate: string | null; note: string | null;
  confirmedAt: string; confirmedBy: string | null; isCorrection: boolean; paid: string | null;
}
export interface StatementHistoryRow {
  id: string; amount: string | null; currency: string | null; reference: string | null; documentDate: string | null;
  isVoid: boolean; reason: string | null; correctsId: string | null; createdAt: string; createdBy: string | null;
}
export interface MovementTotal { amount: string | null; count: number; other: number }
export interface Reconciliation {
  timeZone: string; month: string; monthFrom: string; monthTo: string;
  account: Omit<ProviderAccount, "balance">;
  opening: BalanceReading | null; closing: BalanceReading | null;
  topups: MovementTotal; adjustments: MovementTotal; usage: ProviderUsage;
  /** From the opening balance's moment to the closing balance's moment (or the month's end). */
  span: { until: string; topups: string; adjustments: string; usage: ProviderUsage } | null;
  statement: StatementInForce | null; history: StatementHistoryRow[];
}
export type ConsolidateResult = { ok: true; months: number } | { ok: false; code: string };

// ---- Exact arithmetic ----
const units = (text: string | null): bigint => toUnits(text) ?? 0n;
/** a − b for two known amounts. */
export const subAmounts = (a: string, b: string): string => fromUnits(units(a) - units(b));
const NOTHING: Money = { amount: null, count: 0, unknown: 0 };
const plus = (m: Money, row: { amount: string | null; count: number; unknown: number }): Money =>
  ({ amount: addAmounts(m.amount, row.amount), count: m.count + row.count, unknown: m.unknown + row.unknown });

// ---- Summary of recorded expenses ----
export interface ExpenseSummary {
  currency: string;
  /** Costs by expense category (invoices and other expense documents entered by hand). */
  byCategory: { categoryId: string | null; money: Money }[];
  expenses: Money;
  fees: Money;
  /** Money that actually left for those expenses. A different thing from the cost: never added to it. */
  payments: Money;
  outstanding: { amount: string | null; count: number };
}
/**
 * One summary per currency from the confirmed period totals. Statements of provider accounts are left
 * out here: they are shown with their account, where they replace that month's provider figures.
 */
export function summarizeExpenses(data: Pick<ExpensesData, "rows" | "sources" | "outstanding">): ExpenseSummary[] {
  const provider = new Set(data.sources.filter((s) => s.providerAccountId).map((s) => s.id));
  const out = new Map<string, ExpenseSummary & { categories: Map<string, Money> }>();
  const get = (currency: string) => {
    let s = out.get(currency);
    if (!s) {
      s = { currency, byCategory: [], expenses: NOTHING, fees: NOTHING, payments: NOTHING, outstanding: { amount: null, count: 0 }, categories: new Map() };
      out.set(currency, s);
    }
    return s;
  };
  for (const row of data.rows) {
    if (!row.confirmed) continue;
    const s = get(row.currency ?? "");
    if (row.nature === "payment_fee") s.fees = plus(s.fees, row);
    else if (row.nature === "monetary_payment") s.payments = plus(s.payments, row);
    else if (!(row.sourceId && provider.has(row.sourceId))) {
      s.expenses = plus(s.expenses, row);
      const key = row.categoryId ?? "";
      s.categories.set(key, plus(s.categories.get(key) ?? NOTHING, row));
    }
  }
  for (const o of data.outstanding) get(o.currency).outstanding = { amount: o.amount, count: o.count };
  return [...out.values()]
    .map(({ categories, ...s }) => ({ ...s, byCategory: [...categories.entries()].map(([categoryId, money]) => ({ categoryId: categoryId || null, money })) }))
    .sort((a, b) => a.currency.localeCompare(b.currency));
}

// ---- Provider accounts in the period ----
export function monthsBetween(first: string, last: string): string[] {
  const out: string[] = [];
  let year = Number(first.slice(0, 4));
  let month = Number(first.slice(5, 7));
  for (let i = 0; i < 400; i += 1) {
    const text = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-01`;
    if (text > last) break;
    out.push(text);
    month += 1;
    if (month > 12) { month = 1; year += 1; }
  }
  return out;
}
export interface ProviderLine {
  account: ProviderAccount;
  /** Money paid into the account in the period, per currency. */
  topups: TopupTotal[];
  /** Months with a confirmed statement, and their amounts per currency. */
  confirmed: { currency: string; amount: string }[];
  confirmedMonths: number;
  /** For months WITHOUT a statement only: what the provider stated, and what was estimated. Never added to each other or to `confirmed`. */
  reported: string | null;
  estimated: string | null;
  unknownOps: number;
  otherCurrency: number;
  /** Months of the period not consolidated yet: their consumption is not shown, not zero. */
  missingMonths: string[];
  /** Unpaid part of the statements (accounts that are billed after use). */
  unpaid: { currency: string; amount: string }[];
}
const PAID_AFTER_USE = ["subscription", "usage"];
export const paidAfterUse = (billingMethod: string): boolean => PAID_AFTER_USE.includes(billingMethod);

/** One line per provider account. A month counts once: by its statement, or else by the provider's figures. */
export function providerLines(data: Pick<ExpensesData, "accounts" | "topups" | "months" | "statements" | "firstMonth" | "lastMonth">): ProviderLine[] {
  const months = monthsBetween(data.firstMonth, data.lastMonth);
  return data.accounts.map((account) => {
    const statements = new Map(data.statements.filter((s) => s.accountId === account.id).map((s) => [s.month, s] as const));
    const cache = new Map(data.months.filter((m) => m.accountId === account.id).map((m) => [m.month, m] as const));
    const confirmed = new Map<string, string | null>();
    const unpaid = new Map<string, string | null>();
    let reported: string | null = null;
    let estimated: string | null = null;
    let unknownOps = 0;
    let otherCurrency = 0;
    const missingMonths: string[] = [];
    for (const month of months) {
      const statement = statements.get(month);
      if (statement && statement.amount !== null && statement.currency) {
        confirmed.set(statement.currency, addAmounts(confirmed.get(statement.currency) ?? null, statement.amount));
        if (paidAfterUse(account.billingMethod)) {
          const left = units(statement.amount) - units(statement.paid);
          if (left > 0n) unpaid.set(statement.currency, addAmounts(unpaid.get(statement.currency) ?? null, fromUnits(left)));
        }
        continue;
      }
      const m = cache.get(month);
      if (!m) { missingMonths.push(month); continue; }
      reported = addAmounts(reported, addAmounts(m.summaries, m.reportedOps));
      estimated = addAmounts(estimated, m.estimatedOps);
      unknownOps += m.unknownOps;
      otherCurrency += m.summariesOther + m.otherOps;
    }
    const pairs = (map: Map<string, string | null>) =>
      [...map.entries()].flatMap(([currency, amount]) => (amount === null ? [] : [{ currency, amount }]));
    return {
      account, topups: data.topups.filter((t) => t.accountId === account.id), confirmed: pairs(confirmed), confirmedMonths: statements.size,
      reported, estimated, unknownOps, otherCurrency, missingMonths, unpaid: pairs(unpaid),
    };
  });
}

// ---- Reconciliation ----
export interface ReconciliationView {
  /** Provider's own figures for the month: its totals plus operations it stated a cost for. */
  reported: string | null;
  estimated: string | null;
  /** Opening + top-ups + corrections − consumption, between the two recorded balances. Null without an opening balance. */
  calculated: string | null;
  calculatedUntil: string | null;
  /** Recorded closing balance − calculated balance. Null unless both exist. */
  difference: string | null;
  /** Statement − (provider figures + estimates) of the month, in the account's currency. */
  statementDifference: string | null;
  /** Something needed is missing, so the figures above do not cover everything. */
  limits: ("unknown_ops" | "other_currency" | "no_opening" | "no_closing" | "statement_currency" | "estimates_used")[];
  status: "confirmed" | "open";
}
export function reconcile(r: Reconciliation): ReconciliationView {
  const limits: ReconciliationView["limits"] = [];
  const u = r.usage;
  const reported = addAmounts(u.summaries, u.reportedOps);
  if (u.unknownOps > 0 || (r.span?.usage.unknownOps ?? 0) > 0) limits.push("unknown_ops");
  if (u.summariesOther + u.otherOps + r.topups.other + r.adjustments.other > 0) limits.push("other_currency");
  if (!r.opening) limits.push("no_opening");
  if (!r.closing) limits.push("no_closing");
  let calculated: string | null = null;
  if (r.opening && r.span) {
    const s = r.span.usage;
    if (s.estimatedOps !== null) limits.push("estimates_used");
    calculated = fromUnits(units(r.opening.amount) + units(r.span.topups) + units(r.span.adjustments)
      - units(s.summaries) - units(s.reportedOps) - units(s.estimatedOps));
  }
  const difference = calculated !== null && r.closing ? subAmounts(r.closing.amount, calculated) : null;
  let statementDifference: string | null = null;
  if (r.statement && r.statement.amount !== null) {
    if (r.statement.currency !== r.account.currency) limits.push("statement_currency");
    else if (reported !== null || u.estimatedOps !== null) statementDifference = subAmounts(r.statement.amount, addAmounts(reported, u.estimatedOps) ?? "0");
  }
  return {
    reported, estimated: u.estimatedOps, calculated, calculatedUntil: r.span?.until ?? null, difference, statementDifference, limits,
    status: r.statement ? "confirmed" : "open",
  };
}

// ---- Breakdown ----
export const EXPENSE_BREAKDOWNS = ["period", "source", "category", "department", "type"] as const;
export type ExpenseBreakdown = (typeof EXPENSE_BREAKDOWNS)[number];
export const isExpenseBreakdown = (value: unknown): value is ExpenseBreakdown =>
  typeof value === "string" && (EXPENSE_BREAKDOWNS as readonly string[]).includes(value);
export interface ExpenseBreakdownLine { key: string; currency: string; money: Money }
/**
 * Confirmed recorded amounts grouped by one thing and currency. Source, category and department show costs
 * only, without provider statements: a department total is a breakdown of the same expense records.
 */
export function expenseBreakdown(data: Pick<ExpensesData, "rows" | "series" | "sources">, by: ExpenseBreakdown): ExpenseBreakdownLine[] {
  const provider = new Set(data.sources.filter((s) => s.providerAccountId).map((s) => s.id));
  const lines = new Map<string, ExpenseBreakdownLine>();
  const put = (key: string, currency: string | null, row: { amount: string | null; count: number; unknown: number }) => {
    const id = `${key}\u0000${currency ?? ""}`;
    const line = lines.get(id) ?? { key, currency: currency ?? "", money: NOTHING };
    line.money = plus(line.money, row);
    lines.set(id, line);
  };
  if (by === "period") {
    for (const row of data.series) if (row.confirmed) put(`${row.bucket}|${row.nature}`, row.currency, row);
  } else {
    for (const row of data.rows) {
      if (!row.confirmed || (row.sourceId && provider.has(row.sourceId) && row.nature === "document_confirmed_expense")) continue;
      if (by === "type") put(row.nature, row.currency, row);
      else if (row.nature === "document_confirmed_expense") {
        put((by === "source" ? row.sourceId : by === "department" ? row.departmentId : row.categoryId) ?? "", row.currency, row);
      }
    }
  }
  return [...lines.values()].sort((a, b) => a.key.localeCompare(b.key) || a.currency.localeCompare(b.currency));
}

// ---- What may be done with a record ----
export type ExpenseKind = "statement" | "expense" | "payment" | "fee";
export const expenseKind = (r: Pick<ExpenseRecord, "nature" | "periodStart">): ExpenseKind =>
  r.nature === "payment_fee" ? "fee" : r.nature === "monetary_payment" ? "payment" : r.periodStart ? "statement" : "expense";
const inForce = (r: ExpenseRecord): boolean => !r.isVoid && r.correctedBy === null;
/** What is still unpaid of an expense in force; null when nothing is. */
export function unpaidOf(r: ExpenseRecord): string | null {
  if (r.nature !== "document_confirmed_expense" || !inForce(r) || r.amount === null) return null;
  const left = units(r.amount) - units(r.paid);
  return left > 0n ? fromUnits(left) : null;
}
/** Fees follow their payment source and cannot be corrected by hand; an expense with payments is corrected after its payments. */
export const expenseCorrectable = (r: ExpenseRecord): boolean =>
  inForce(r) && r.origin !== "imported" && expenseKind(r) !== "fee" && (expenseKind(r) === "payment" || units(r.paid) === 0n);

// ---- Input ----
const uuid = z.string().uuid();
const dateText = z.string().regex(DATE_TEXT);
const monthText = z.string().regex(/^\d{4}-\d{2}-01$/);
const optionalText = (max: number) => z.string().trim().max(max).nullable();
const amountText = z.string().regex(/^\d{1,12}(\.\d{1,4})?$/);
const currencyText = z.string().regex(/^[A-Z]{3}$/);
const departmentFilter = z.union([z.literal(NO_DEPARTMENT), uuid]).nullable();
export const expensesQuerySchema = z.object({ period: z.enum(INCOME_PERIODS), from: dateText.nullable(), to: dateText.nullable(), department: departmentFilter });
const expenseFields = {
  sourceId: uuid, categoryId: uuid, amount: amountText, currency: currencyText, date: dateText,
  reference: optionalText(200), note: optionalText(1000),
  /** Optional: an expense without a department is valid and shows as unassigned. */
  departmentId: uuid.nullable(),
};
export const expenseEntrySchema = z.object({ ...expenseFields, paid: z.boolean(), paymentDate: dateText.nullable(), clientKey: uuid });
export const expensePaymentSchema = z.object({ recordId: uuid, amount: amountText, date: dateText, reference: optionalText(200), clientKey: uuid });
/** `entry` for a manual expense; `change` for a payment or a statement (they keep their source and link). */
export const expenseCorrectionSchema = z.object({
  recordId: uuid, action: z.enum(["replace", "cancel"]), reason: z.string().trim().min(3).max(500),
  entry: z.object(expenseFields).nullable(),
  change: z.object({ amount: amountText, currency: currencyText.nullable(), date: dateText, reference: optionalText(200), note: optionalText(1000) }).nullable(),
});
export const statementSchema = z.object({
  accountId: uuid, month: monthText, amount: amountText, currency: currencyText, date: dateText,
  reference: z.string().trim().min(1).max(200), note: optionalText(1000), clientKey: uuid,
});
export const reconciliationQuerySchema = z.object({ accountId: uuid, month: monthText });
export const consolidateSchema = z.object({ months: z.array(monthText).min(1).max(24) });
export const expenseRecordsSchema = z.object({
  from: dateText, to: dateText, nature: z.enum(EXPENSE_NATURES).nullable(), sourceId: uuid.nullable(), categoryId: uuid.nullable(),
  department: departmentFilter,
  before: z.object({ at: z.string().min(10).max(40), id: uuid }).nullable(),
});
export const topupsQuerySchema = z.object({
  from: dateText, to: dateText, accountId: uuid.nullable(), before: z.object({ at: z.string().min(10).max(40), id: uuid }).nullable(),
});
export type ExpensesQuery = z.infer<typeof expensesQuerySchema>;
export type ExpenseEntry = z.infer<typeof expenseEntrySchema>;
export type ExpensePayment = z.infer<typeof expensePaymentSchema>;
export type ExpenseCorrection = z.infer<typeof expenseCorrectionSchema>;
export type StatementInput = z.infer<typeof statementSchema>;
export type ExpenseRecordsQuery = z.infer<typeof expenseRecordsSchema>;
export type TopupsQuery = z.infer<typeof topupsQuerySchema>;

// ---- Page address ----
export interface ExpensesSearch { period?: IncomePeriod; from?: string; to?: string; by?: ExpenseBreakdown; account?: string; month?: string; dept?: string }
export type ExpensesPatch = { [K in keyof ExpensesSearch]?: ExpensesSearch[K] | null };
const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function expensesSearch(raw: Record<string, unknown>): ExpensesSearch {
  const out: ExpensesSearch = {};
  const period = raw["period"];
  if (typeof period === "string" && (INCOME_PERIODS as readonly string[]).includes(period) && period !== "month") out.period = period as IncomePeriod;
  if (out.period === "custom") {
    const from = raw["from"];
    const to = raw["to"];
    if (typeof from === "string" && DATE_TEXT.test(from)) out.from = from;
    if (typeof to === "string" && DATE_TEXT.test(to)) out.to = to;
  }
  const by = raw["by"];
  if (isExpenseBreakdown(by) && by !== "period") out.by = by;
  const account = raw["account"];
  if (typeof account === "string" && UUID_TEXT.test(account)) out.account = account;
  const month = raw["month"];
  if (typeof month === "string" && /^\d{4}-\d{2}-01$/.test(month)) out.month = month;
  const dept = raw["dept"];
  if (typeof dept === "string" && (dept === NO_DEPARTMENT || UUID_TEXT.test(dept))) out.dept = dept;
  return out;
}
export const mergeExpensesSearch = (prev: ExpensesSearch, patch: ExpensesPatch): ExpensesSearch =>
  expensesSearch({ ...prev, ...patch } as Record<string, unknown>);
