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
  /** The part with a documented conversion into the reporting currency. */
  reporting: string | null; converted: number;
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
/** Whether the owner expects a monthly statement for a provider account. Null = not configured yet. */
export const STATEMENT_REQUIREMENTS = ["required", "not_applicable"] as const;
export type StatementRequirement = (typeof STATEMENT_REQUIREMENTS)[number];
export interface ProviderAccount {
  id: string; providerName: string; serviceName: string; currency: string; billingMethod: string; monitoring: boolean;
  balance: BalanceReading | null;
  statement: StatementRequirement | null;
}
export interface TopupTotal { accountId: string; currency: string; amount: string | null; count: number }
/** Consumption of one account between two moments, as Provider Finance holds it, in the account's currency. */
export interface ProviderUsage {
  summaries: string | null; summariesCount: number; summariesOther: number;
  reportedOps: string | null; estimatedOps: string | null; opsCount: number; unknownOps: number; otherOps: number;
}
/** `daysAt`: when the month's days were worked out; null = the month has a monthly figure only. */
export interface ProviderMonth extends ProviderUsage { accountId: string; month: string; currency: string; computedAt: string; daysAt: string | null }
/** Operations of one account on one day (those no provider total covers), in the account's currency. */
export interface ProviderDay {
  accountId: string; day: string; currency: string; reportedOps: string | null; estimatedOps: string | null;
  opsCount: number; unknownOps: number; otherOps: number;
}
/** A provider's own total with the time it really covers. `inside`: it lies wholly inside the chosen period. */
export interface ProviderTotal {
  accountId: string; from: string; to: string; amount: string | null; currency: string; inside: boolean; firstMonth: string; lastMonth: string;
}
/** The accounting class of a provider account from the first day of a month on. */
export interface ProviderClass { accountId: string; categoryId: string | null; departmentId: string | null; from: string; createdAt: string }
export interface StatementRef {
  id: string; accountId: string; month: string; amount: string | null; currency: string | null; reference: string | null;
  documentDate: string | null; paid: string | null;
  /** The recorded payment deadline; null = none recorded. */
  dueDate: string | null;
}
export interface OutstandingTotal { currency: string; amount: string | null; count: number }
/** Unpaid manual expenses whose recorded deadline has passed. `since`: the earliest of those deadlines. */
export interface OverdueTotal { currency: string; amount: string | null; count: number; since: string | null }
export interface ExpensesData {
  rights: AccountingRights;
  period: IncomePeriod; from: string; to: string; today: string; byDay: boolean; timeZone: string; reportingCurrency: string;
  ready: boolean; firstMonth: string; lastMonth: string;
  /** False when the period cuts a month: provider consumption exists by whole months only. */
  wholeMonths: boolean;
  rows: ExpenseRow[]; series: ExpenseSeriesRow[]; sources: ExpenseSource[]; categories: ExpenseCategory[];
  accounts: ProviderAccount[]; topups: TopupTotal[]; months: ProviderMonth[]; statements: StatementRef[]; outstanding: OutstandingTotal[];
  /** A part of `outstanding`, never added to it. */
  overdue: OverdueTotal[];
  departments: ExpenseDepartment[];
  /** The department filter the figures were read with. */
  department: DepartmentFilter;
  /** Days of the months the period cuts, provider totals touching the period, and the classes of provider accounts. */
  days: ProviderDay[]; providerTotals: ProviderTotal[]; providerTotalsMore: boolean; classes: ProviderClass[];
}
export interface ExpenseRecord {
  id: string; nature: ExpenseNature; amount: string | null; currency: string | null; occurredAt: string; origin: string;
  sourceId: string | null; categoryId: string | null; sourceRef: string | null; note: string | null; reason: string | null;
  isVoid: boolean; correctsId: string | null; correctedBy: string | null; relatesTo: string | null;
  periodStart: string | null; documentDate: string | null; paid: string | null; createdAt: string; createdBy: string | null;
  departmentId: string | null;
  /** The recorded payment deadline of an expense or statement; null = none recorded. */
  dueDate: string | null;
}
export interface ExpenseRecordsPage { rows: ExpenseRecord[]; more: boolean; timeZone: string }
export interface TopupRecord {
  id: string; accountId: string; amount: string | null; currency: string; occurredAt: string; transactionRef: string | null;
  receiptRef: string | null; note: string | null; recordedAt: string; recordedBy: string | null;
}
export interface TopupsPage { rows: TopupRecord[]; more: boolean; timeZone: string }
export interface StatementInForce {
  id: string; amount: string | null; currency: string | null; reference: string | null; documentDate: string | null; note: string | null;
  confirmedAt: string; confirmedBy: string | null; isCorrection: boolean; paid: string | null; dueDate: string | null;
}
export interface StatementHistoryRow {
  id: string; amount: string | null; currency: string | null; reference: string | null; documentDate: string | null;
  isVoid: boolean; reason: string | null; correctsId: string | null; createdAt: string; createdBy: string | null;
}
export interface MovementTotal { amount: string | null; count: number; other: number }
export interface Reconciliation {
  timeZone: string; month: string; monthFrom: string; monthTo: string;
  account: Omit<ProviderAccount, "balance" | "statement">;
  opening: BalanceReading | null; closing: BalanceReading | null;
  topups: MovementTotal; adjustments: MovementTotal; usage: ProviderUsage;
  /** From the opening balance's moment to the closing balance's moment (or the month's end). */
  span: { until: string; topups: string; adjustments: string; usage: ProviderUsage } | null;
  statement: StatementInForce | null; history: StatementHistoryRow[];
  /** What was recorded between each balance and the edge of the month it stands for. */
  openingGap: BalanceGap | null; closingGap: BalanceGap | null;
}
/** `before`: the balance was recorded before the edge. Amounts are in the account's currency. */
export interface BalanceGap {
  before: boolean; edge: string; usage: ProviderUsage; topups: string; adjustments: string; movements: number; otherCurrency: number;
}
/** The recorded balances at the two edges of one completed month of one account, for Financial Control. */
export interface BalanceReview {
  accountId: string; month: string; opening: BalanceReading | null; closing: BalanceReading | null;
  openingGap: BalanceGap | null; closingGap: BalanceGap | null; topups: MovementTotal; adjustments: MovementTotal;
  /** Both balances exist, but the bounded check did not reach this month. */
  skipped: boolean;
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
export type MonthBasis = "statement" | "provider" | "days" | "missing";
/** One month of one account inside the period. `whole` = the period holds the whole month. */
export interface ProviderMonthLine {
  month: string; from: string; to: string; whole: boolean; basis: MonthBasis;
  confirmed: { currency: string; amount: string } | null;
  reported: string | null; estimated: string | null; unknownOps: number; otherCurrency: number;
  categoryId: string | null; departmentId: string | null;
}
/** A figure that covers more than the chosen period: shown with its real coverage, never counted in the period. */
export interface ProviderExcluded { kind: "statement" | "total"; from: string; to: string; amount: string | null; currency: string | null }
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
  /** Every month of the period, the way it was counted. */
  months: ProviderMonthLine[];
  /** Parts of months the period cuts, counted by their days. */
  partial: { month: string; from: string; to: string }[];
  /** Days of cut months that are not worked out yet: their consumption is not shown, not zero. */
  missingDays: { month: string; from: string; to: string }[];
  excluded: ProviderExcluded[];
}
const PAID_AFTER_USE = ["subscription", "usage"];
export const paidAfterUse = (billingMethod: string): boolean => PAID_AFTER_USE.includes(billingMethod);
/** The last day of the month that starts on `month`. */
export function monthEnd(month: string): string {
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
}
/** The class in force for a month: the newest one that applies from that month or an earlier one. */
export function classOf(classes: ProviderClass[], accountId: string, month: string): ProviderClass | null {
  let best: ProviderClass | null = null;
  for (const c of classes) {
    if (c.accountId !== accountId || c.from > month) continue;
    if (!best || c.from > best.from || (c.from === best.from && c.createdAt > best.createdAt)) best = c;
  }
  return best;
}

type ProviderInput = Pick<ExpensesData, "accounts" | "topups" | "months" | "statements" | "firstMonth" | "lastMonth" | "from" | "to" | "days" | "providerTotals" | "classes">;
/**
 * One line per provider account. A month the period holds whole counts once: by its statement, or else by
 * the provider's figures. A month the period cuts is counted by its days only: the operations of those days
 * and the provider totals lying wholly inside the period. A monthly statement or a total that covers more
 * than the period is listed with its real coverage and stays out — a month's amount is never a day's expense.
 */
export function providerLines(data: ProviderInput): ProviderLine[] {
  const months = monthsBetween(data.firstMonth, data.lastMonth);
  return data.accounts.map((account) => {
    const statements = new Map(data.statements.filter((s) => s.accountId === account.id).map((s) => [s.month, s] as const));
    const cache = new Map(data.months.filter((m) => m.accountId === account.id).map((m) => [m.month, m] as const));
    const days = data.days.filter((d) => d.accountId === account.id);
    const totals = data.providerTotals.filter((x) => x.accountId === account.id);
    const confirmed = new Map<string, string | null>();
    const unpaid = new Map<string, string | null>();
    let reported: string | null = null;
    let estimated: string | null = null;
    let unknownOps = 0;
    let otherCurrency = 0;
    let confirmedMonths = 0;
    const missingMonths: string[] = [];
    const monthLines: ProviderMonthLine[] = [];
    const partial: ProviderLine["partial"] = [];
    const missingDays: ProviderLine["missingDays"] = [];
    const excluded: ProviderExcluded[] = [];
    for (const total of totals) {
      // A total that began before the period reaches into it: it cannot be split.
      if (total.firstMonth < data.firstMonth) excluded.push({ kind: "total", from: total.from, to: total.to, amount: total.amount, currency: total.currency });
    }
    for (const month of months) {
      const end = monthEnd(month);
      const from = month < data.from ? data.from : month;
      const to = end > data.to ? data.to : end;
      const whole = from === month && to === end;
      const cls = classOf(data.classes, account.id, month);
      const line: ProviderMonthLine = {
        month, from, to, whole, basis: "missing", confirmed: null, reported: null, estimated: null, unknownOps: 0, otherCurrency: 0,
        categoryId: cls?.categoryId ?? null, departmentId: cls?.departmentId ?? null,
      };
      monthLines.push(line);
      const statement = statements.get(month);
      const m = cache.get(month);
      if (whole) {
        if (statement && statement.amount !== null && statement.currency) {
          line.basis = "statement";
          line.confirmed = { currency: statement.currency, amount: statement.amount };
          confirmedMonths += 1;
          confirmed.set(statement.currency, addAmounts(confirmed.get(statement.currency) ?? null, statement.amount));
          if (paidAfterUse(account.billingMethod)) {
            const left = units(statement.amount) - units(statement.paid);
            if (left > 0n) unpaid.set(statement.currency, addAmounts(unpaid.get(statement.currency) ?? null, fromUnits(left)));
          }
          continue;
        }
        if (!m) { missingMonths.push(month); continue; }
        line.basis = "provider";
        line.reported = addAmounts(m.summaries, m.reportedOps);
        line.estimated = m.estimatedOps;
        line.unknownOps = m.unknownOps;
        line.otherCurrency = m.summariesOther + m.otherOps;
      } else {
        partial.push({ month, from, to });
        if (statement) excluded.push({ kind: "statement", from: month, to: end, amount: statement.amount, currency: statement.currency });
        for (const total of totals) {
          if (total.firstMonth !== month) continue;
          if (!total.inside) excluded.push({ kind: "total", from: total.from, to: total.to, amount: total.amount, currency: total.currency });
          else if (total.currency === account.currency) line.reported = addAmounts(line.reported, total.amount);
          else line.otherCurrency += 1;
        }
        if (!m || !m.daysAt) {
          missingDays.push({ month, from, to });
          if (line.reported !== null) line.basis = "days";
        } else {
          line.basis = "days";
          for (const d of days) {
            if (d.day < from || d.day > to) continue;
            line.reported = addAmounts(line.reported, d.reportedOps);
            line.estimated = addAmounts(line.estimated, d.estimatedOps);
            line.unknownOps += d.unknownOps;
            line.otherCurrency += d.otherOps;
          }
        }
      }
      reported = addAmounts(reported, line.reported);
      estimated = addAmounts(estimated, line.estimated);
      unknownOps += line.unknownOps;
      otherCurrency += line.otherCurrency;
    }
    const pairs = (map: Map<string, string | null>) =>
      [...map.entries()].flatMap(([currency, amount]) => (amount === null ? [] : [{ currency, amount }]));
    return {
      account, topups: data.topups.filter((t) => t.accountId === account.id), confirmed: pairs(confirmed), confirmedMonths,
      reported, estimated, unknownOps, otherCurrency, missingMonths, unpaid: pairs(unpaid), months: monthLines, partial, missingDays, excluded,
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
  /** What each recorded balance says about the first and the last moment of the month. */
  openingEdge: EdgeBalance | null; closingEdge: EdgeBalance | null;
}
/**
 * How a recorded balance relates to the edge of the month:
 * `exact` — recorded at that moment; `calculated` — worked out from a nearby balance and the movements
 * recorded in between, all of them known; `estimated` — the same, but estimates were needed;
 * `nearby` — a balance of another moment that cannot be carried to the edge reliably.
 */
export type EdgeKind = "exact" | "calculated" | "estimated" | "nearby";
export interface EdgeBalance { kind: EdgeKind; amount: string | null; at: string; recorded: string }
export function edgeBalance(reading: BalanceReading | null, gap: BalanceGap | null): EdgeBalance | null {
  if (!reading) return null;
  const base = { at: reading.at, recorded: reading.amount };
  if (!gap) return { kind: "nearby", amount: null, ...base };
  const apart = Math.abs(Date.parse(reading.at) - Date.parse(gap.edge));
  if (Number.isFinite(apart) && apart <= 60_000) return { kind: "exact", amount: reading.amount, ...base };
  const u = gap.usage;
  // A provider total, an unknown cost or another currency in between cannot be carried over a part of its time.
  if (u.unknownOps > 0 || u.otherOps > 0 || u.summariesOther > 0 || u.summariesCount > 0 || gap.otherCurrency > 0) return { kind: "nearby", amount: null, ...base };
  const moved = units(gap.topups) + units(gap.adjustments) - units(u.reportedOps) - units(u.estimatedOps);
  const amount = fromUnits(gap.before ? units(reading.amount) + moved : units(reading.amount) - moved);
  return { kind: u.estimatedOps !== null ? "estimated" : "calculated", amount, ...base };
}
/**
 * Statement − (the provider's own figures + estimates) of the same month, both in the account's currency.
 * Null when the provider recorded no figure at all: nothing to compare with is not a difference of zero.
 */
export function statementGap(statement: string, u: Pick<ProviderUsage, "summaries" | "reportedOps" | "estimatedOps">): string | null {
  const reported = addAmounts(u.summaries, u.reportedOps);
  return reported !== null || u.estimatedOps !== null ? subAmounts(statement, addAmounts(reported, u.estimatedOps) ?? "0") : null;
}
// ---- Calculated against confirmed balance, from consolidated data ----
export type BalanceLimit =
  | "skipped" | "no_opening" | "no_closing" | "not_consolidated" | "outdated" | "unknown_ops" | "other_currency" | "period_mismatch" | "nearby_balance";
/**
 * `difference`: every part is recorded and known. `estimated`: the same sum, but estimates were needed, so
 * it is not a confirmed discrepancy. `match`: no difference. `insufficient`: something needed is missing,
 * outdated or not comparable — nothing is compared.
 */
export interface BalanceCheck {
  kind: "difference" | "estimated" | "match" | "insufficient"; limits: BalanceLimit[];
  calculated: string | null; confirmed: string | null; difference: string | null; confirmedAt: string | null;
}
/**
 * Opening balance + top-ups + corrections − consumption of the month, against the recorded closing balance.
 * The balances are carried to the edges of the month by `edgeBalance`; the consumption is the consolidated
 * provider month, which must have been worked out after the month ended. Only the account's own currency
 * and only figures that cover exactly this month are compared.
 */
export function balanceCheck(r: BalanceReview, month: ProviderMonth | undefined, totals: ProviderTotal[]): BalanceCheck {
  const limits: BalanceLimit[] = [];
  const none = (): BalanceCheck => ({ kind: "insufficient", limits, calculated: null, confirmed: null, difference: null, confirmedAt: r.closing?.at ?? null });
  if (r.skipped) { limits.push("skipped"); return none(); }
  if (!r.opening) limits.push("no_opening");
  if (!r.closing) limits.push("no_closing");
  if (!month) limits.push("not_consolidated");
  else {
    // A month worked out before it ended does not hold the whole month.
    if (month.computedAt.slice(0, 10) <= monthEnd(r.month)) limits.push("outdated");
    if (month.unknownOps > 0) limits.push("unknown_ops");
    if (month.otherOps + month.summariesOther > 0) limits.push("other_currency");
  }
  if (r.topups.other + r.adjustments.other > 0 && !limits.includes("other_currency")) limits.push("other_currency");
  // A provider total that reaches into the month from outside, or out of it, cannot be split.
  if (totals.some((x) => x.accountId === r.accountId && x.firstMonth <= r.month && x.lastMonth >= r.month && !(x.firstMonth === r.month && x.lastMonth === r.month))) {
    limits.push("period_mismatch");
  }
  const opening = edgeBalance(r.opening, r.openingGap);
  const closing = edgeBalance(r.closing, r.closingGap);
  if ((opening && opening.amount === null) || (closing && closing.amount === null)) limits.push("nearby_balance");
  if (limits.length > 0 || !month || !opening || !closing || opening.amount === null || closing.amount === null) return none();
  const calculated = fromUnits(units(opening.amount) + units(r.topups.amount) + units(r.adjustments.amount)
    - units(month.summaries) - units(month.reportedOps) - units(month.estimatedOps));
  const difference = subAmounts(closing.amount, calculated);
  const estimated = opening.kind === "estimated" || closing.kind === "estimated" || month.estimatedOps !== null;
  return {
    kind: units(difference) === 0n ? "match" : estimated ? "estimated" : "difference", limits,
    calculated, confirmed: closing.amount, difference, confirmedAt: closing.at,
  };
}

// ---- Payment deadlines ----
/** A deadline has passed only when one is recorded and its day is over. No deadline = never overdue. */
export const deadlinePassed = (dueDate: string | null, today: string): boolean => dueDate !== null && dueDate < today;
export interface OverdueStatement { accountId: string; month: string; currency: string; amount: string; dueDate: string }
/** Statements of accounts billed after use that are not fully paid and whose recorded deadline has passed. */
export function overdueStatements(data: Pick<ExpensesData, "statements" | "accounts" | "today">): OverdueStatement[] {
  const out: OverdueStatement[] = [];
  for (const s of data.statements) {
    const account = data.accounts.find((a) => a.id === s.accountId);
    if (!account || !paidAfterUse(account.billingMethod) || s.amount === null || !s.currency || s.dueDate === null) continue;
    const left = units(s.amount) - units(s.paid);
    if (left > 0n && deadlinePassed(s.dueDate, data.today)) out.push({ accountId: s.accountId, month: s.month, currency: s.currency, amount: fromUnits(left), dueDate: s.dueDate });
  }
  return out;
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
    else statementDifference = statementGap(r.statement.amount, u);
  }
  return {
    reported, estimated: u.estimatedOps, calculated, calculatedUntil: r.span?.until ?? null, difference, statementDifference, limits,
    status: r.statement ? "confirmed" : "open",
    openingEdge: edgeBalance(r.opening, r.openingGap), closingEdge: edgeBalance(r.closing, r.closingGap),
  };
}

// ---- Breakdown ----
export const EXPENSE_BREAKDOWNS = ["period", "source", "category", "department", "type"] as const;
export type ExpenseBreakdown = (typeof EXPENSE_BREAKDOWNS)[number];
export const isExpenseBreakdown = (value: unknown): value is ExpenseBreakdown =>
  typeof value === "string" && (EXPENSE_BREAKDOWNS as readonly string[]).includes(value);
/** `basis`: a recorded expense, or provider consumption by its confirmation — the three are never added together. */
export type BreakdownBasis = "recorded" | "provider_confirmed" | "provider_reported" | "provider_estimated";
export interface ExpenseBreakdownLine { key: string; currency: string; money: Money; basis: BreakdownBasis }
type BreakdownInput = Pick<ExpensesData, "rows" | "series" | "sources" | "department"> & ProviderInput;
/**
 * Confirmed recorded amounts grouped by one thing and currency, and — by source, category and department —
 * the consumption of provider accounts under the class each account had in each month. A total of a
 * category or a department is a breakdown of the same figures the summary shows, never an extra expense.
 */
export function expenseBreakdown(data: BreakdownInput, by: ExpenseBreakdown): ExpenseBreakdownLine[] {
  const provider = new Set(data.sources.filter((s) => s.providerAccountId).map((s) => s.id));
  const sourceOf = new Map(data.sources.filter((s) => s.providerAccountId).map((s) => [s.providerAccountId ?? "", s.id] as const));
  const lines = new Map<string, ExpenseBreakdownLine>();
  const put = (key: string, currency: string | null, row: { amount: string | null; count: number; unknown: number }, basis: BreakdownBasis = "recorded") => {
    const id = `${key}\u0000${currency ?? ""}\u0000${basis}`;
    const line = lines.get(id) ?? { key, currency: currency ?? "", money: NOTHING, basis };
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
    if (by !== "type") {
      for (const line of providerLines(data)) {
        for (const m of line.months) {
          if (data.department !== null && (data.department === NO_DEPARTMENT ? m.departmentId !== null : m.departmentId !== data.department)) continue;
          const key = (by === "source" ? sourceOf.get(line.account.id) ?? `account:${line.account.id}` : by === "department" ? m.departmentId : m.categoryId) ?? "";
          const one = (amount: string) => ({ amount, count: 1, unknown: 0 });
          if (m.confirmed) put(key, m.confirmed.currency, one(m.confirmed.amount), "provider_confirmed");
          if (m.reported !== null) put(key, line.account.currency, one(m.reported), "provider_reported");
          if (m.estimated !== null) put(key, line.account.currency, one(m.estimated), "provider_estimated");
        }
      }
    }
  }
  return [...lines.values()].sort((a, b) => a.key.localeCompare(b.key) || a.currency.localeCompare(b.currency) || a.basis.localeCompare(b.basis));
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
/** `dueDate`: the optional payment deadline; null = none. */
export const expenseEntrySchema = z.object({ ...expenseFields, paid: z.boolean(), paymentDate: dateText.nullable(), dueDate: dateText.nullable(), clientKey: uuid });
/** Sets, changes (with a reason) or removes (`date` null, with a reason) the deadline of an expense or statement in force. */
export const deadlineSchema = z.object({ recordId: uuid, date: dateText.nullable(), reason: optionalText(500) });
export type DeadlineInput = z.infer<typeof deadlineSchema>;
export const statementRequirementSchema = z.object({ accountId: uuid, statement: z.enum(["required", "not_applicable", "not_configured"]) });
export type StatementRequirementInput = z.infer<typeof statementRequirementSchema>;
export const expensePaymentSchema = z.object({ recordId: uuid, amount: amountText, date: dateText, reference: optionalText(200), clientKey: uuid });
/** `entry` for a manual expense; `change` for a payment or a statement (they keep their source and link). */
export const expenseCorrectionSchema = z.object({
  recordId: uuid, action: z.enum(["replace", "cancel"]), reason: z.string().trim().min(3).max(500),
  entry: z.object(expenseFields).nullable(),
  change: z.object({ amount: amountText, currency: currencyText.nullable(), date: dateText, reference: optionalText(200), note: optionalText(1000) }).nullable(),
});
export const statementSchema = z.object({
  accountId: uuid, month: monthText, amount: amountText, currency: currencyText, date: dateText,
  reference: z.string().trim().min(1).max(200), note: optionalText(1000), dueDate: dateText.nullable(), clientKey: uuid,
});
export const reconciliationQuerySchema = z.object({ accountId: uuid, month: monthText });
/** `from`: the first month the class applies to. A month already begun needs `confirmEarlier` and a reason. */
export const providerClassSchema = z.object({
  accountId: uuid, categoryId: uuid.nullable(), departmentId: uuid.nullable(), from: monthText,
  confirmEarlier: z.boolean(), reason: optionalText(500),
});
export type ProviderClassInput = z.infer<typeof providerClassSchema>;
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
