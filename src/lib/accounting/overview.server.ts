// Project Joy Accounting, Financial Overview and reports, server side (Order 35.5). Reached only through
// overview.functions.ts. Nothing is calculated here a second time: the overview and every report are put
// together from the same answers the Income, Expenses and Charity pages get, each read only when the
// caller holds the right for it — so a total can never tell more than the person may see.
import { hasAccounting, type AccountingRights, type AccountingSave } from "./model";
import { previousRange } from "./overview";
import type {
  ConversionData, ConversionEntry, ConversionHistoryRow, ConversionInput, CreditData, CreditRow, ExportDetailsQuery, ExportStart,
  FinancialScope, FinancialsData, FinancialsQuery, UndocumentedCounts,
} from "./overview";
import type { IncomeRecord } from "./income";
import type { ExpenseRecord, TopupRecord } from "./expenses";
import type { TransferRecord } from "./charity";
import { isIncomePeriod } from "./income";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;
async function service(): Promise<Loose> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}
type Raw = Record<string, unknown>;
const text = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const count = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : 0;
  return Number.isSafeInteger(n) && n >= 0 ? n : 0;
};
const countOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : count(v));
const decimal = (v: unknown): string | null =>
  typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v) ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : null;
const list = (v: unknown): Raw[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Raw[]) : []);
const object = (v: unknown): Raw | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : null);
function answer(result: { data: unknown; error: unknown }): Raw {
  if (result.error || !result.data || typeof result.data !== "object") throw new Error("unavailable");
  const row = result.data as Raw;
  if (row["ok"] !== true) throw new Error(text(row["error"]) === "forbidden" ? "forbidden" : "unavailable");
  return row;
}
function saved(result: { data: unknown; error: unknown }): AccountingSave {
  if (result.error || !result.data || typeof result.data !== "object") return { ok: false, code: "failed" };
  const row = result.data as Raw;
  return row["ok"] === true ? { ok: true } : { ok: false, code: text(row["error"]) ?? "failed" };
}

export const scopeOf = (rights: AccountingRights): FinancialScope => ({
  income: hasAccounting(rights, "view_income"), expenses: hasAccounting(rights, "view_expenses"), charity: hasAccounting(rights, "view_charity"),
  credits: hasAccounting(rights, "view_overview"), documents: hasAccounting(rights, "view_documents"),
  exportReports: hasAccounting(rights, "export_reports"),
});

async function credits(db: Loose, actor: string, from: string, to: string): Promise<CreditData> {
  const row = answer(await db.rpc("accounting_credit_summary", { p_actor: actor, p_from: from, p_to: to }));
  const rows: CreditRow[] = list(row["rows"]).map((r) => ({
    type: String(r["type"]), bucket: String(r["bucket"] ?? ""), direction: Number(r["direction"]) < 0 ? -1 : 1,
    credits: count(r["credits"]), count: count(r["count"]),
  }));
  const b = object(row["balances"]) ?? {};
  const whole = (v: unknown): number => { const n = Number(v); return Number.isSafeInteger(n) ? n : 0; };
  return {
    rows, missingMonths: Array.isArray(row["missingMonths"]) ? row["missingMonths"].filter((m): m is string => typeof m === "string") : [],
    computedAt: text(row["computedAt"]),
    balances: { bonus: whole(b["bonus"]), purchased: whole(b["purchased"]), reserved: whole(b["reserved"]), wallets: count(b["wallets"]), at: String(b["at"] ?? "") },
  };
}
async function undocumented(db: Loose, actor: string, from: string, to: string): Promise<UndocumentedCounts> {
  const row = answer(await db.rpc("accounting_records_undocumented", { p_actor: actor, p_from: from, p_to: to }));
  return {
    income: countOrNull(row["income"]), expenses: countOrNull(row["expenses"]), statements: countOrNull(row["statements"]),
    payments: countOrNull(row["payments"]), charity: countOrNull(row["charity"]),
  };
}

/**
 * Everything the overview or a report shows for one period. Each part is read by the function its own page
 * uses and only with the right for it; a part the caller may not see is null.
 */
export async function financialsData(actor: string, rights: AccountingRights, query: FinancialsQuery): Promise<FinancialsData> {
  const db = await service();
  const scope = scopeOf(rights);
  const custom = query.period === "custom";
  const range = await db.rpc("accounting_period_range", { p_period: query.period, p_from: custom ? query.from : null, p_to: custom ? query.to : null });
  const rng = range.error || !range.data || typeof range.data !== "object" ? null : (range.data as Raw);
  const from = rng ? text(rng["from"]) : null;
  const to = rng ? text(rng["to"]) : null;
  if (!rng || rng["ok"] !== true || !from || !to || !isIncomePeriod(query.period)) throw new Error("unavailable");
  const base = { period: query.period, from: custom ? query.from : null, to: custom ? query.to : null };
  const [{ readAccountingSettings }, incomeApi, expensesApi, charityApi] = await Promise.all([
    import("./accounting.server"), import("./income.server"), import("./expenses.server"), import("./charity.server"),
  ]);
  const hasDocuments = scope.documents && (scope.income || scope.expenses || scope.charity);
  const [settings, income, expenses, charity, credit, und] = await Promise.all([
    readAccountingSettings(),
    scope.income ? incomeApi.incomeData(actor, rights, base) : null,
    scope.expenses ? expensesApi.expensesData(actor, rights, { ...base, department: null }) : null,
    scope.charity ? charityApi.charityData(actor, rights, base) : null,
    scope.credits ? credits(db, actor, from, to) : null,
    hasDocuments ? undocumented(db, actor, from, to) : null,
  ]);
  let previous: FinancialsData["previous"] = null;
  const before = query.compare ? previousRange(from, to) : null;
  if (before && (scope.income || scope.expenses)) {
    const earlier = { period: "custom" as const, from: before.from, to: before.to };
    const [pIncome, pExpenses] = await Promise.all([
      scope.income ? incomeApi.incomeData(actor, rights, earlier) : null,
      scope.expenses ? expensesApi.expensesData(actor, rights, { ...earlier, department: null }) : null,
    ]);
    previous = { from: before.from, to: before.to, income: pIncome, expenses: pExpenses };
  }
  return {
    rights, scope, period: query.period, from, to, today: text(rng["today"]) ?? to, timeZone: settings.timeZone,
    reportingCurrency: settings.reportingCurrency, fiscalYearStartMonth: settings.fiscalYearStartMonth, tax: settings.tax,
    preparedAt: new Date().toISOString(), income, expenses, charity, credits: credit, undocumented: und, previous,
  };
}

/** Works out the credit movements of whole months from the wallet history, one month per database call. Wallets are only read. */
export async function consolidateCredits(actor: string | null, months: string[]): Promise<AccountingSave> {
  const db = await service();
  for (const month of months) {
    const result = saved(await db.rpc("accounting_credit_consolidate", { p_actor: actor, p_month: month }));
    if (!result.ok) return result;
  }
  return { ok: true };
}

/**
 * The site's own refresh of the credit statistics of the current and the previous month, for a schedule.
 * It reads the wallet history and writes only Accounting's own daily totals; no wallet is touched.
 */
export async function consolidateRecentCredits(): Promise<AccountingSave> {
  const now = new Date();
  const first = (offset: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1)).toISOString().slice(0, 10);
  return consolidateCredits(null, [first(-1), first(0)]);
}

/** Writes the export to the action history. The database refuses a caller without the export right. */
export async function logExport(actor: string, value: ExportStart): Promise<AccountingSave> {
  const db = await service();
  return saved(await db.rpc("accounting_report_export_log", { p_actor: actor, p_value: {
    kind: value.kind, format: value.format, period: value.period, from: value.from, to: value.to, details: value.details,
  } }));
}

export type ExportDetailsPage =
  | { detail: "income"; rows: IncomeRecord[]; more: boolean }
  | { detail: "expenses"; rows: ExpenseRecord[]; more: boolean }
  | { detail: "topups"; rows: TopupRecord[]; more: boolean }
  | { detail: "charity"; rows: TransferRecord[]; more: boolean };
/** One page of single records for an export, read by the same functions the record lists use. */
export async function exportDetails(actor: string, q: ExportDetailsQuery, pageSize: number): Promise<ExportDetailsPage> {
  if (q.detail === "income") {
    const page = await (await import("./income.server")).incomeRecords(actor, {
      from: q.from, to: q.to, nature: null, origin: null, sourceId: null, categoryId: null, currency: null, before: q.before,
    }, pageSize);
    return { detail: "income", rows: page.rows, more: page.more };
  }
  if (q.detail === "expenses") {
    const page = await (await import("./expenses.server")).expenseRecords(actor, {
      from: q.from, to: q.to, nature: null, sourceId: null, categoryId: null, department: null, before: q.before,
    }, pageSize);
    return { detail: "expenses", rows: page.rows, more: page.more };
  }
  if (q.detail === "topups") {
    const page = await (await import("./expenses.server")).providerTopups(actor, { from: q.from, to: q.to, accountId: null, before: q.before }, pageSize);
    return { detail: "topups", rows: page.rows, more: page.more };
  }
  const page = await (await import("./charity.server")).charityTransfers(actor, { from: q.from, to: q.to, sourceId: null, collectionId: null, before: q.before }, pageSize);
  return { detail: "charity", rows: page.rows, more: page.more };
}

// ---- Documented conversions ----
const entry = (v: unknown): ConversionEntry | null => {
  const r = object(v);
  const currency = r ? text(r["currency"]) : null;
  const rate = r ? decimal(r["rate"]) : null;
  const amount = r ? decimal(r["amount"]) : null;
  const rateDate = r ? text(r["rateDate"]) : null;
  const rateSource = r ? text(r["rateSource"]) : null;
  return currency && rate !== null && amount !== null && rateDate && rateSource ? { currency, rate, amount, rateDate, rateSource } : null;
};
export async function conversionData(actor: string, recordId: string): Promise<ConversionData> {
  const db = await service();
  const row = answer(await db.rpc("accounting_conversion_get", { p_actor: actor, p_record: recordId }));
  const history: ConversionHistoryRow[] = list(row["history"]).map((r) => ({
    id: String(r["id"]), isVoid: r["isVoid"] === true, currency: text(r["currency"]), rate: decimal(r["rate"]), rateDate: text(r["rateDate"]),
    rateSource: text(r["rateSource"]), amount: decimal(r["amount"]), reason: text(r["reason"]), createdAt: String(r["createdAt"]),
    createdBy: text(r["createdBy"]),
  }));
  return {
    reportingCurrency: String(row["reportingCurrency"]), amount: decimal(row["amount"]), currency: text(row["currency"]),
    inForce: row["inForce"] === true, current: entry(row["current"]), history,
    canEnter: row["canEnter"] === true, canCorrect: row["canCorrect"] === true,
  };
}
/** Enters, replaces or cancels the documented conversion of one record. The record and its amount never change. */
export async function setConversion(actor: string, value: ConversionInput): Promise<AccountingSave> {
  if (value.action === "set" && (!value.rate || !value.rateDate || !value.rateSource)) return { ok: false, code: "invalid" };
  const db = await service();
  return saved(await db.rpc("accounting_conversion_set", { p_actor: actor, p_record: value.recordId, p_value: {
    action: value.action, rate: value.rate, rateDate: value.rateDate, rateSource: value.rateSource, reason: value.reason,
  } }));
}
