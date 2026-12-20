// Project Joy Accounting, Income (Order 35.1): the browser-safe model. The database prepares the period
// totals; this file only arranges them into the summary lines. Amounts are decimal text and are added
// with whole-number arithmetic, never as JavaScript numbers. Currencies are never added together, and an
// unknown amount is never treated as zero.
import { z } from "zod";
import type { AccountingRights } from "./model";

// ---- Periods ----
/** The reporting periods of every Accounting page. A week runs from Monday to Sunday. */
export const INCOME_PERIODS = ["today", "yesterday", "week", "prev_week", "month", "prev_month", "quarter", "year", "custom"] as const;
export type IncomePeriod = (typeof INCOME_PERIODS)[number];
export const isIncomePeriod = (value: unknown): value is IncomePeriod =>
  typeof value === "string" && (INCOME_PERIODS as readonly string[]).includes(value);
export const DATE_TEXT = /^\d{4}-\d{2}-\d{2}$/;
export const isDateText = (value: unknown): value is string => typeof value === "string" && DATE_TEXT.test(value);

// ---- Record kinds shown in Income ----
export const INCOME_NATURES = ["monetary_income", "customer_refund", "payment_fee", "payment_settlement"] as const;
export type IncomeNature = (typeof INCOME_NATURES)[number];
export const isIncomeNature = (value: unknown): value is IncomeNature =>
  typeof value === "string" && (INCOME_NATURES as readonly string[]).includes(value);

// ---- Exact decimals ----
const SCALE = 8;
const UNIT = 10n ** BigInt(SCALE);
/** Decimal text to whole units; null when the text is not a plain decimal. */
export function toUnits(text: string | null): bigint | null {
  if (text === null) return null;
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text.trim());
  if (!match) return null;
  const fraction = (match[3] ?? "").slice(0, SCALE).padEnd(SCALE, "0");
  const units = BigInt(match[2] ?? "0") * UNIT + BigInt(fraction);
  return match[1] === "-" ? -units : units;
}
/** Whole units back to decimal text with at least two decimals. */
export function fromUnits(units: bigint): string {
  const negative = units < 0n;
  const abs = negative ? -units : units;
  const whole = abs / UNIT;
  let fraction = (abs % UNIT).toString().padStart(SCALE, "0").replace(/0+$/, "");
  if (fraction.length < 2) fraction = fraction.padEnd(2, "0");
  return `${negative ? "-" : ""}${whole.toString()}.${fraction}`;
}
/** Adds two amounts; an unknown amount (null) adds nothing and never becomes zero by itself. */
export function addAmounts(a: string | null, b: string | null): string | null {
  const x = toUnits(a);
  const y = toUnits(b);
  if (x === null) return y === null ? null : fromUnits(y);
  return fromUnits(y === null ? x : x + y);
}

// ---- What the server returns ----
export interface IncomeRow {
  nature: IncomeNature; sourceId: string | null; categoryId: string | null; currency: string | null; confirmed: boolean;
  amount: string | null; count: number; unknown: number; tax: string | null; taxCount: number;
  /** The part with a documented conversion into the reporting currency: its converted total and how many records it holds. */
  reporting: string | null; converted: number;
}
export interface IncomeSeriesRow {
  bucket: string; nature: IncomeNature; currency: string | null; confirmed: boolean; amount: string | null; count: number; unknown: number;
}
export interface IncomeSource { id: string; sourceType: string; name: string; active: boolean }
export interface IncomeCategory { id: string; name: string; active: boolean }
/** A connection to one of the site's own payment record systems. */
export interface IncomeConnection {
  key: string; sourceId: string | null; captureMode: string; historyMode: string; historyDoneAt: string | null;
  lastRecordedAt: string | null; lastError: string | null; lastErrorAt: string | null; waiting: number;
}
export interface IncomeData {
  rights: AccountingRights;
  period: IncomePeriod; from: string; to: string; today: string; byDay: boolean;
  timeZone: string; reportingCurrency: string; importsEnabled: boolean;
  /** False when the totals are not prepared for the accounting time zone: figures would be incomplete. */
  ready: boolean;
  rows: IncomeRow[]; series: IncomeSeriesRow[]; sources: IncomeSource[]; categories: IncomeCategory[]; connections: IncomeConnection[];
}
export interface IncomeRecord {
  id: string; nature: IncomeNature; amount: string | null; currency: string | null; taxAmount: string | null; occurredAt: string;
  origin: string; confirmation: string; sourceId: string | null; categoryId: string | null; sourceRef: string | null;
  note: string | null; reason: string | null; isVoid: boolean; correctsId: string | null; correctedBy: string | null;
  relatesTo: string | null; customerId: string | null; createdAt: string; createdBy: string | null;
}
export interface IncomeRecordsPage { rows: IncomeRecord[]; more: boolean; timeZone: string }
export type TotalsStep = { ok: true; done: boolean } | { ok: false; code: string };

// ---- Summary ----
/** `amount` null with a count above zero means: records exist, none with a known amount. */
export interface Money { amount: string | null; count: number; unknown: number }
const NOTHING: Money = { amount: null, count: 0, unknown: 0 };
const plus = (m: Money, row: { amount: string | null; count: number; unknown: number }): Money =>
  ({ amount: addAmounts(m.amount, row.amount), count: m.count + row.count, unknown: m.unknown + row.unknown });

export type NetReceipts =
  | { known: true; amount: string }
  | { known: false; reason: "unknown_amounts" | "fees_unknown" | "nothing" };
export interface CurrencySummary {
  /** "" = records whose amount, and therefore currency, is unknown. */
  currency: string;
  customerPayments: Money; creditSales: Money; otherPayments: Money;
  subscription: Money; advertising: Money; other: Money;
  income: Money; unconfirmed: Money; refunds: Money; fees: Money; payouts: Money;
  tax: { amount: string | null; count: number };
  net: NetReceipts;
}
const emptySummary = (currency: string): CurrencySummary => ({
  currency, customerPayments: NOTHING, creditSales: NOTHING, otherPayments: NOTHING, subscription: NOTHING, advertising: NOTHING,
  other: NOTHING, income: NOTHING, unconfirmed: NOTHING, refunds: NOTHING, fees: NOTHING, payouts: NOTHING,
  tax: { amount: null, count: 0 }, net: { known: false, reason: "nothing" },
});

/**
 * The income summary, one per currency. Only confirmed amounts enter the lines; amounts that are not
 * confirmed are shown apart. Net receipts = income − refunds − fees, and only when nothing needed for it
 * is unknown: every automatically recorded payment must have its fee recorded, and no amount may be missing.
 */
export function summarizeIncome(data: Pick<IncomeData, "rows" | "sources" | "connections">): CurrencySummary[] {
  const connectionOf = new Map<string, string>();
  for (const c of data.connections) if (c.sourceId) connectionOf.set(c.sourceId, c.key);
  const typeOf = new Map(data.sources.map((s) => [s.id, s.sourceType] as const));
  const byCurrency = new Map<string, CurrencySummary>();
  const paymentsCounted = new Map<string, number>();
  const feesCounted = new Map<string, number>();
  const get = (currency: string): CurrencySummary => {
    let s = byCurrency.get(currency);
    if (!s) { s = emptySummary(currency); byCurrency.set(currency, s); }
    return s;
  };
  for (const row of data.rows) {
    const currency = row.currency ?? "";
    const s = get(currency);
    const connection = row.sourceId ? connectionOf.get(row.sourceId) : undefined;
    if (row.nature === "monetary_income") {
      if (!row.confirmed) { s.unconfirmed = plus(s.unconfirmed, row); continue; }
      s.income = plus(s.income, row);
      if (row.taxCount > 0) s.tax = { amount: addAmounts(s.tax.amount, row.tax), count: s.tax.count + row.taxCount };
      if (connection) {
        s.customerPayments = plus(s.customerPayments, row);
        if (connection === "credit_purchases") s.creditSales = plus(s.creditSales, row);
        else s.otherPayments = plus(s.otherPayments, row);
        paymentsCounted.set(currency, (paymentsCounted.get(currency) ?? 0) + row.count);
      } else {
        const type = row.sourceId ? typeOf.get(row.sourceId) : undefined;
        if (type === "subscription") s.subscription = plus(s.subscription, row);
        else if (type === "advertising") s.advertising = plus(s.advertising, row);
        else s.other = plus(s.other, row);
      }
    } else if (!row.confirmed) {
      continue;
    } else if (row.nature === "customer_refund") {
      s.refunds = plus(s.refunds, row);
    } else if (row.nature === "payment_fee") {
      s.fees = plus(s.fees, row);
      if (connection) feesCounted.set(currency, (feesCounted.get(currency) ?? 0) + row.count);
    } else {
      s.payouts = plus(s.payouts, row);
    }
  }
  const anyUnknown = [...byCurrency.values()].some((s) => s.income.unknown + s.refunds.unknown + s.fees.unknown > 0);
  for (const s of byCurrency.values()) {
    if (s.currency === "") continue;
    if (s.income.count + s.refunds.count + s.fees.count === 0) continue;
    if (anyUnknown) { s.net = { known: false, reason: "unknown_amounts" }; continue; }
    if ((feesCounted.get(s.currency) ?? 0) < (paymentsCounted.get(s.currency) ?? 0)) { s.net = { known: false, reason: "fees_unknown" }; continue; }
    const net = (toUnits(s.income.amount) ?? 0n) - (toUnits(s.refunds.amount) ?? 0n) - (toUnits(s.fees.amount) ?? 0n);
    s.net = { known: true, amount: fromUnits(net) };
  }
  return [...byCurrency.values()].sort((a, b) => a.currency.localeCompare(b.currency));
}

// ---- Breakdowns ----
export const BREAKDOWNS = ["period", "source", "category", "type"] as const;
export type Breakdown = (typeof BREAKDOWNS)[number];
export const isBreakdown = (value: unknown): value is Breakdown =>
  typeof value === "string" && (BREAKDOWNS as readonly string[]).includes(value);
export interface BreakdownLine { key: string; currency: string; money: Money }

/** Confirmed amounts grouped by one thing and by currency. Source and category show income only. */
export function breakdownOf(data: Pick<IncomeData, "rows" | "series">, by: Breakdown): BreakdownLine[] {
  const lines = new Map<string, BreakdownLine>();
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
      if (!row.confirmed) continue;
      if (by === "type") put(row.nature, row.currency, row);
      else if (row.nature === "monetary_income") put((by === "source" ? row.sourceId : row.categoryId) ?? "", row.currency, row);
    }
  }
  return [...lines.values()].sort((a, b) => a.key.localeCompare(b.key) || a.currency.localeCompare(b.currency));
}

// ---- Availability of income sources ----
/**
 * What each kind of income can show today, said as it is:
 * `connection` — an existing record system of the site is connected (its own state says whether recording runs);
 * `credits_only` — paid with credits, so no separate money is ever received;
 * `none` — the site has no record of this kind yet, nothing can be connected; money of this kind is entered by hand.
 */
export const INCOME_AVAILABILITY = [
  { key: "credit_sales", kind: "connection", connection: "credit_purchases" },
  { key: "customer_payments", kind: "connection", connection: "payment_records" },
  { key: "gift_cards", kind: "credits_only", connection: null },
  { key: "subscriptions", kind: "none", connection: null },
  { key: "advertising", kind: "none", connection: null },
  { key: "refunds", kind: "none", connection: null },
  { key: "fees", kind: "none", connection: null },
  { key: "payouts", kind: "none", connection: null },
] as const;
export type ConnectionState = "locked" | "recording" | "error";
/** `locked` = built, waiting for the owner's authorization. */
export const connectionState = (c: IncomeConnection | undefined, importsEnabled: boolean): ConnectionState =>
  !c || !importsEnabled || c.captureMode !== "live" ? "locked" : c.lastError && c.waiting > 0 ? "error" : "recording";

// ---- Input ----
const uuid = z.string().uuid();
const dateText = z.string().regex(DATE_TEXT);
const optionalText = (max: number) => z.string().trim().max(max).nullable();
export const AMOUNT_TEXT = /^\d{1,12}(\.\d{1,4})?$/;
export const incomeQuerySchema = z.object({ period: z.enum(INCOME_PERIODS), from: dateText.nullable(), to: dateText.nullable() });
const entryFields = {
  sourceId: uuid, categoryId: uuid,
  amount: z.string().regex(AMOUNT_TEXT), currency: z.string().regex(/^[A-Z]{3}$/), date: dateText,
  reference: optionalText(200), note: optionalText(1000),
};
/** `clientKey` is made once per opened form: sending the same form twice gives one record. */
export const incomeEntrySchema = z.object({ ...entryFields, clientKey: uuid });
export const incomeCorrectionSchema = z.object({
  recordId: uuid, action: z.enum(["replace", "cancel"]), reason: z.string().trim().min(3).max(500),
  entry: z.object(entryFields).nullable(),
});
export const incomeRecordsSchema = z.object({
  from: dateText, to: dateText,
  nature: z.enum(INCOME_NATURES).nullable(), origin: z.enum(["manual", "imported"]).nullable(),
  sourceId: uuid.nullable(), categoryId: uuid.nullable(), currency: z.string().regex(/^[A-Z]{3}$/).nullable(),
  before: z.object({ at: z.string().min(10).max(40), id: uuid }).nullable(),
});
export type IncomeQuery = z.infer<typeof incomeQuerySchema>;
export type IncomeEntry = z.infer<typeof incomeEntrySchema>;
export type IncomeCorrection = z.infer<typeof incomeCorrectionSchema>;
export type IncomeRecordsQuery = z.infer<typeof incomeRecordsSchema>;

/** May this record be corrected by hand? Only a manual income record that is still in force. */
export const correctable = (r: IncomeRecord): boolean =>
  r.origin === "manual" && r.nature === "monetary_income" && !r.isVoid && r.correctedBy === null;

// ---- Page address ----
export interface IncomeSearch { period?: IncomePeriod; from?: string; to?: string; by?: Breakdown }
export type IncomePatch = { period?: IncomePeriod | null; from?: string | null; to?: string | null; by?: Breakdown | null };
/** Keeps only what the page understands; the current month and the breakdown by period are the defaults. */
export function incomeSearch(raw: Record<string, unknown>): IncomeSearch {
  const out: IncomeSearch = {};
  const period = raw["period"];
  if (isIncomePeriod(period) && period !== "month") out.period = period;
  if (out.period === "custom") {
    if (isDateText(raw["from"])) out.from = raw["from"];
    if (isDateText(raw["to"])) out.to = raw["to"];
  }
  const by = raw["by"];
  if (isBreakdown(by) && by !== "period") out.by = by;
  return out;
}
export const mergeIncomeSearch = (prev: IncomeSearch, patch: IncomePatch): IncomeSearch =>
  incomeSearch({ ...prev, ...patch } as Record<string, unknown>);
