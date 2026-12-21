// Project Joy Accounting, Expenses, server side (Order 35.2). Reached only through expenses.functions.ts
// and the consolidation route. Provider Finance is read through database functions that check the
// accounting right themselves: an accountant sees the financial summaries of provider accounts without
// any right in Provider Finance, and never a key, a generator or a setting. No provider is contacted.
import { isIncomePeriod } from "./income";
import { isExpenseNature } from "./expenses";
import type {
  BalanceReading, ConsolidateResult, ExpenseCategory, ExpenseCorrection, ExpenseDepartment, ExpenseEntry, ExpensePayment, ExpenseRecord,
  ExpenseRecordsPage, ExpenseRecordsQuery, ExpenseRow, ExpenseSeriesRow, ExpenseSource, ExpensesData, ExpensesQuery, MovementTotal,
  BalanceGap, BalanceReview, DeadlineInput, OutstandingTotal, OverdueTotal, StatementRequirementInput, ProviderAccount, ProviderClass, ProviderClassInput, ProviderDay, ProviderMonth, ProviderTotal, ProviderUsage, Reconciliation, StatementHistoryRow, StatementInForce,
  StatementInput, StatementRef, TopupRecord, TopupTotal, TopupsPage, TopupsQuery,
} from "./expenses";
import type { AccountingRights, AccountingSave } from "./model";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;
async function service(): Promise<Loose> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}
/** Which provider each generator key belongs to — the same map Provider Finance uses for its own expenses. */
async function engines(): Promise<Record<string, string>> {
  const { engineProviders } = await import("@/lib/provider-finance/admin.server");
  return engineProviders();
}
type Raw = Record<string, unknown>;
const text = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const count = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : 0;
  return Number.isSafeInteger(n) && n >= 0 ? n : 0;
};
const decimal = (v: unknown): string | null => (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v) ? v : null);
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
const reading = (v: unknown): BalanceReading | null => {
  const r = object(v);
  const amount = r ? decimal(r["amount"]) : null;
  const at = r ? text(r["at"]) : null;
  return r && amount !== null && at ? { amount, at, kind: String(r["kind"]) } : null;
};
const usage = (v: unknown): ProviderUsage => {
  const r = object(v) ?? {};
  return {
    summaries: decimal(r["summaries"]), summariesCount: count(r["summariesCount"]), summariesOther: count(r["summariesOther"]),
    reportedOps: decimal(r["reportedOps"]), estimatedOps: decimal(r["estimatedOps"]), opsCount: count(r["opsCount"]),
    unknownOps: count(r["unknownOps"]), otherOps: count(r["otherOps"]),
  };
};
const account = (r: Raw): Omit<ProviderAccount, "balance" | "statement"> => ({
  id: String(r["id"]), providerName: String(r["providerName"]), serviceName: String(r["serviceName"]), currency: String(r["currency"]),
  billingMethod: String(r["billingMethod"]), monitoring: r["monitoring"] === true,
});
const movement = (v: unknown): MovementTotal => {
  const r = object(v) ?? {};
  return { amount: decimal(r["amount"]), count: count(r["count"]), other: count(r["other"]) };
};

export async function expensesData(actor: string, rights: AccountingRights, query: ExpensesQuery): Promise<ExpensesData> {
  const db = await service();
  const row = answer(await db.rpc("accounting_expenses_summary", {
    p_actor: actor, p_period: query.period, p_from: query.period === "custom" ? query.from : null,
    p_to: query.period === "custom" ? query.to : null, p_department: query.department,
  }));
  const rows: ExpenseRow[] = [];
  for (const r of list(row["rows"])) {
    const nature = r["nature"];
    if (!isExpenseNature(nature)) continue;
    rows.push({
      nature, sourceId: text(r["sourceId"]), categoryId: text(r["categoryId"]), departmentId: text(r["departmentId"]), currency: text(r["currency"]),
      confirmed: r["confirmed"] === true, amount: decimal(r["amount"]), count: count(r["count"]), unknown: count(r["unknown"]),
      reporting: decimal(r["reporting"]), converted: count(r["converted"]),
    });
  }
  const series: ExpenseSeriesRow[] = [];
  for (const r of list(row["series"])) {
    const nature = r["nature"];
    const bucket = text(r["bucket"]);
    if (!isExpenseNature(nature) || !bucket) continue;
    series.push({ bucket, nature, currency: text(r["currency"]), confirmed: r["confirmed"] === true, amount: decimal(r["amount"]), count: count(r["count"]), unknown: count(r["unknown"]) });
  }
  const sources: ExpenseSource[] = list(row["sources"]).map((r) => ({
    id: String(r["id"]), sourceType: String(r["sourceType"]), name: String(r["name"]), active: r["active"] === true,
    providerAccountId: text(r["providerAccountId"]), automatic: r["automatic"] === true,
  }));
  const categories: ExpenseCategory[] = list(row["categories"]).map((r) => ({ id: String(r["id"]), name: String(r["name"]), active: r["active"] === true }));
  const accounts: ProviderAccount[] = list(row["accounts"]).map((r) => ({
    ...account(r), balance: reading(r["balance"]),
    statement: r["statement"] === "required" || r["statement"] === "not_applicable" ? r["statement"] : null,
  }));
  const topups: TopupTotal[] = list(row["topups"]).map((r) => ({
    accountId: String(r["accountId"]), currency: String(r["currency"]), amount: decimal(r["amount"]), count: count(r["count"]),
  }));
  const months: ProviderMonth[] = list(row["months"]).map((r) => ({
    ...usage(r), accountId: String(r["accountId"]), month: String(r["month"]), currency: String(r["currency"]), computedAt: String(r["computedAt"]),
    daysAt: text(r["daysAt"]),
  }));
  const days: ProviderDay[] = list(row["days"]).map((r) => ({
    accountId: String(r["accountId"]), day: String(r["day"]), currency: String(r["currency"]), reportedOps: decimal(r["reportedOps"]),
    estimatedOps: decimal(r["estimatedOps"]), opsCount: count(r["opsCount"]), unknownOps: count(r["unknownOps"]), otherOps: count(r["otherOps"]),
  }));
  // The database hands over one total more than the page takes, to say honestly when there are more.
  const allTotals = list(row["providerTotals"]);
  const providerTotals: ProviderTotal[] = allTotals.slice(0, 2000).map((r) => ({
    accountId: String(r["accountId"]), from: String(r["from"]), to: String(r["to"]), amount: decimal(r["amount"]), currency: String(r["currency"]),
    inside: r["inside"] === true, firstMonth: String(r["firstMonth"]), lastMonth: String(r["lastMonth"]),
  }));
  const classes: ProviderClass[] = list(row["classes"]).map((r) => ({
    accountId: String(r["accountId"]), categoryId: text(r["categoryId"]), departmentId: text(r["departmentId"]),
    from: String(r["from"]), createdAt: String(r["createdAt"]),
  }));
  const statements: StatementRef[] = list(row["statements"]).map((r) => ({
    id: String(r["id"]), accountId: String(r["accountId"]), month: String(r["month"]), amount: decimal(r["amount"]),
    currency: text(r["currency"]), reference: text(r["reference"]), documentDate: text(r["documentDate"]), paid: decimal(r["paid"]),
    dueDate: text(r["dueDate"]),
  }));
  const overdue: OverdueTotal[] = list(row["overdue"]).map((r) => ({
    currency: String(r["currency"]), amount: decimal(r["amount"]), count: count(r["count"]), since: text(r["since"]),
  }));
  const outstanding: OutstandingTotal[] = list(row["outstanding"]).map((r) => ({ currency: String(r["currency"]), amount: decimal(r["amount"]), count: count(r["count"]) }));
  const departments: ExpenseDepartment[] = list(row["departments"]).map((r) => ({ id: String(r["id"]), name: String(r["name"]), active: r["active"] === true }));
  const period = row["period"];
  const from = text(row["from"]);
  const to = text(row["to"]);
  const firstMonth = text(row["firstMonth"]);
  const lastMonth = text(row["lastMonth"]);
  if (!isIncomePeriod(period) || !from || !to || !firstMonth || !lastMonth) throw new Error("unavailable");
  return {
    rights, period, from, to, today: text(row["today"]) ?? to, byDay: row["byDay"] === true, timeZone: String(row["timeZone"]),
    reportingCurrency: String(row["reportingCurrency"]), ready: row["ready"] === true, firstMonth, lastMonth,
    wholeMonths: row["wholeMonths"] === true, rows, series, sources, categories, accounts, topups, months, statements, outstanding, overdue,
    departments, department: text(row["department"]),
    days, providerTotals, providerTotalsMore: allTotals.length > 2000, classes,
  };
}

export async function expenseRecords(actor: string, query: ExpenseRecordsQuery, pageSize = 25): Promise<ExpenseRecordsPage> {
  const db = await service();
  const row = answer(await db.rpc("accounting_expense_records", {
    p_actor: actor, p_from: query.from, p_to: query.to,
    p_filter: { nature: query.nature, sourceId: query.sourceId, categoryId: query.categoryId, department: query.department },
    p_before_at: query.before?.at ?? null, p_before_id: query.before?.id ?? null, p_limit: pageSize,
  }));
  const limit = count(row["limit"]) || pageSize;
  const rows: ExpenseRecord[] = [];
  for (const r of list(row["rows"]).slice(0, limit)) {
    const nature = r["nature"];
    const occurredAt = text(r["occurredAt"]);
    if (!isExpenseNature(nature) || !occurredAt) continue;
    rows.push({
      id: String(r["id"]), nature, amount: decimal(r["amount"]), currency: text(r["currency"]), occurredAt, origin: String(r["origin"]),
      sourceId: text(r["sourceId"]), categoryId: text(r["categoryId"]), sourceRef: text(r["sourceRef"]), note: text(r["note"]),
      reason: text(r["reason"]), isVoid: r["isVoid"] === true, correctsId: text(r["correctsId"]), correctedBy: text(r["correctedBy"]),
      relatesTo: text(r["relatesTo"]), periodStart: text(r["periodStart"]), documentDate: text(r["documentDate"]), paid: decimal(r["paid"]),
      createdAt: text(r["createdAt"]) ?? occurredAt, createdBy: text(r["createdBy"]), departmentId: text(r["departmentId"]),
      dueDate: text(r["dueDate"]),
    });
  }
  return { rows, more: row["more"] === true, timeZone: String(row["timeZone"]) };
}

export async function providerTopups(actor: string, query: TopupsQuery, pageSize = 25): Promise<TopupsPage> {
  const db = await service();
  const row = answer(await db.rpc("accounting_provider_topups", {
    p_actor: actor, p_from: query.from, p_to: query.to, p_account: query.accountId,
    p_before_at: query.before?.at ?? null, p_before_id: query.before?.id ?? null, p_limit: pageSize,
  }));
  const limit = count(row["limit"]) || pageSize;
  const rows: TopupRecord[] = [];
  for (const r of list(row["rows"]).slice(0, limit)) {
    const occurredAt = text(r["occurredAt"]);
    if (!occurredAt) continue;
    rows.push({
      id: String(r["id"]), accountId: String(r["accountId"]), amount: decimal(r["amount"]), currency: String(r["currency"]), occurredAt,
      transactionRef: text(r["transactionRef"]), receiptRef: text(r["receiptRef"]), note: text(r["note"]),
      recordedAt: text(r["recordedAt"]) ?? occurredAt, recordedBy: text(r["recordedBy"]),
    });
  }
  return { rows, more: row["more"] === true, timeZone: String(row["timeZone"]) };
}

export async function reconciliation(actor: string, accountId: string, month: string): Promise<Reconciliation> {
  const db = await service();
  const row = answer(await db.rpc("accounting_reconciliation", { p_actor: actor, p_account: accountId, p_month: month, p_engines: await engines() }));
  const acc = object(row["account"]);
  const monthFrom = text(row["monthFrom"]);
  const monthTo = text(row["monthTo"]);
  if (!acc || !monthFrom || !monthTo) throw new Error("unavailable");
  const span = object(row["span"]);
  const st = object(row["statement"]);
  const statement: StatementInForce | null = st ? {
    id: String(st["id"]), amount: decimal(st["amount"]), currency: text(st["currency"]), reference: text(st["reference"]),
    documentDate: text(st["documentDate"]), note: text(st["note"]), confirmedAt: String(st["confirmedAt"]), confirmedBy: text(st["confirmedBy"]),
    isCorrection: st["isCorrection"] === true, paid: decimal(st["paid"]), dueDate: text(st["dueDate"]),
  } : null;
  const history: StatementHistoryRow[] = list(row["history"]).map((r) => ({
    id: String(r["id"]), amount: decimal(r["amount"]), currency: text(r["currency"]), reference: text(r["reference"]),
    documentDate: text(r["documentDate"]), isVoid: r["isVoid"] === true, reason: text(r["reason"]), correctsId: text(r["correctsId"]),
    createdAt: String(r["createdAt"]), createdBy: text(r["createdBy"]),
  }));
  const until = span ? text(span["until"]) : null;
  return {
    timeZone: String(row["timeZone"]), month: String(row["month"]), monthFrom, monthTo, account: account(acc),
    opening: reading(row["opening"]), closing: reading(row["closing"]), topups: movement(row["topups"]), adjustments: movement(row["adjustments"]),
    usage: usage(row["usage"]),
    span: span && until ? { until, topups: decimal(span["topups"]) ?? "0", adjustments: decimal(span["adjustments"]) ?? "0", usage: usage(span["usage"]) } : null,
    statement, history, openingGap: gap(row["openingGap"]), closingGap: gap(row["closingGap"]),
  };
}
function gap(v: unknown): BalanceGap | null {
  const r = object(v);
  const edge = r ? text(r["edge"]) : null;
  if (!r || !edge) return null;
  return {
    before: r["before"] === true, edge, usage: usage(r["usage"]), topups: decimal(r["topups"]) ?? "0", adjustments: decimal(r["adjustments"]) ?? "0",
    movements: count(r["movements"]), otherCurrency: count(r["otherCurrency"]),
  };
}
/** Sets the expense category and the optional department of a provider account from a month on. Earlier months keep theirs. */
export async function classifyProvider(actor: string, c: ProviderClassInput): Promise<AccountingSave> {
  const db = await service();
  return saved(await db.rpc("accounting_provider_classify", { p_actor: actor, p_account: c.accountId, p_value: {
    categoryId: c.categoryId, departmentId: c.departmentId, from: c.from, confirmEarlier: c.confirmEarlier, reason: c.reason,
  } }));
}

/** Refreshes the monthly consolidation of provider consumption, one month per database call. */
export async function consolidateMonths(actor: string | null, months: string[]): Promise<ConsolidateResult> {
  const db = await service();
  const map = await engines();
  let done = 0;
  for (const month of months) {
    const result = await db.rpc("accounting_provider_consolidate", { p_actor: actor, p_month: month, p_engines: map });
    if (result.error || !result.data || typeof result.data !== "object") return { ok: false, code: "failed" };
    const row = result.data as Raw;
    if (row["ok"] !== true) return { ok: false, code: text(row["error"]) ?? "failed" };
    done += 1;
  }
  return { ok: true, months: done };
}
/**
 * The site's own refresh of the current and the previous month, for a schedule. No schedule exists:
 * creating one needs the owner's authorization. It reads stored records only.
 */
export async function consolidateRecentMonths(): Promise<ConsolidateResult> {
  const now = new Date();
  const first = (offset: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1)).toISOString().slice(0, 10);
  return consolidateMonths(null, [first(-1), first(0)]);
}

export async function addExpense(actor: string, e: ExpenseEntry): Promise<AccountingSave> {
  if (e.paid && !e.paymentDate) return { ok: false, code: "invalid_payment_date" };
  const db = await service();
  return saved(await db.rpc("accounting_expense_add", { p_actor: actor, p_value: {
    sourceId: e.sourceId, categoryId: e.categoryId, amount: e.amount, currency: e.currency, date: e.date, reference: e.reference,
    note: e.note, departmentId: e.departmentId, paid: e.paid, paymentDate: e.paid ? e.paymentDate : null, dueDate: e.dueDate, clientKey: e.clientKey,
  } }));
}
export async function payExpense(actor: string, p: ExpensePayment): Promise<AccountingSave> {
  const db = await service();
  return saved(await db.rpc("accounting_expense_pay", {
    p_actor: actor, p_record: p.recordId, p_value: { amount: p.amount, date: p.date, reference: p.reference, clientKey: p.clientKey },
  }));
}
export async function correctExpense(actor: string, c: ExpenseCorrection): Promise<AccountingSave> {
  if (c.action === "replace" && !c.entry && !c.change) return { ok: false, code: "invalid" };
  const db = await service();
  const values = c.action === "cancel" ? {} : c.entry ?? c.change ?? {};
  return saved(await db.rpc("accounting_expense_correct", { p_actor: actor, p_record: c.recordId, p_value: { ...values, action: c.action, reason: c.reason } }));
}
export async function confirmStatement(actor: string, s: StatementInput): Promise<AccountingSave> {
  const db = await service();
  return saved(await db.rpc("accounting_statement_confirm", {
    p_actor: actor, p_account: s.accountId, p_month: s.month,
    p_value: { amount: s.amount, currency: s.currency, date: s.date, reference: s.reference, note: s.note, dueDate: s.dueDate, clientKey: s.clientKey },
  }));
}
/** Sets, changes or removes the recorded payment deadline. The record itself stays as it is; every entry is kept. */
export async function setDeadline(actor: string, d: DeadlineInput): Promise<AccountingSave> {
  const db = await service();
  return saved(await db.rpc("accounting_deadline_set", { p_actor: actor, p_record: d.recordId, p_value: { date: d.date, reason: d.reason } }));
}
/** Whether a monthly statement is expected for a provider account. A setting only: no figure changes. */
export async function setStatementRequirement(actor: string, r: StatementRequirementInput): Promise<AccountingSave> {
  const db = await service();
  return saved(await db.rpc("accounting_provider_requirement_set", { p_actor: actor, p_account: r.accountId, p_statement: r.statement }));
}
/**
 * The recorded balances at the edges of the completed months since `from` (twelve at most), for Financial
 * Control. Single operations are read only for the short time between a balance and its edge.
 */
export async function balanceReviews(actor: string, from: string): Promise<{ rows: BalanceReview[]; skipped: number }> {
  const db = await service();
  const row = answer(await db.rpc("accounting_balance_review", { p_actor: actor, p_from: from, p_engines: await engines() }));
  const rows: BalanceReview[] = list(row["rows"]).map((r) => ({
    accountId: String(r["accountId"]), month: String(r["month"]), opening: reading(r["opening"]), closing: reading(r["closing"]),
    openingGap: gap(r["openingGap"]), closingGap: gap(r["closingGap"]), topups: movement(r["topups"]), adjustments: movement(r["adjustments"]),
    skipped: r["skipped"] === true,
  }));
  return { rows, skipped: count(row["skipped"]) };
}
