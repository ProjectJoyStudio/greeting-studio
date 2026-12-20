// Project Joy Accounting, Income, server side (Order 35.1). Reached only through income.functions.ts and
// the capture route. Every read and change runs in a database function that checks the caller again;
// figures come from the period totals, single records only on request and one page at a time.
import { isIncomeNature, isIncomePeriod } from "./income";
import type {
  IncomeCategory, IncomeConnection, IncomeCorrection, IncomeData, IncomeEntry, IncomeQuery, IncomeRecord, IncomeRecordsPage,
  IncomeRecordsQuery, IncomeRow, IncomeSeriesRow, IncomeSource, TotalsStep,
} from "./income";
import type { AccountingRights, AccountingSave } from "./model";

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
/** A decimal as text. A JSON number is turned into text without arithmetic; anything else is unknown. */
const decimal = (v: unknown): string | null =>
  typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v) ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : null;
const list = (v: unknown): Raw[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Raw[]) : []);

/** The database's answer, or the reason it refused. */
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

export async function incomeData(actor: string, rights: AccountingRights, query: IncomeQuery): Promise<IncomeData> {
  const db = await service();
  const row = answer(await db.rpc("accounting_income_summary", {
    p_actor: actor, p_period: query.period, p_from: query.period === "custom" ? query.from : null,
    p_to: query.period === "custom" ? query.to : null,
  }));
  const rows: IncomeRow[] = [];
  for (const r of list(row["rows"])) {
    const nature = r["nature"];
    if (!isIncomeNature(nature)) continue;
    rows.push({
      nature, sourceId: text(r["sourceId"]), categoryId: text(r["categoryId"]), currency: text(r["currency"]),
      confirmed: r["confirmed"] === true, amount: decimal(r["amount"]), count: count(r["count"]), unknown: count(r["unknown"]),
      tax: decimal(r["tax"]), taxCount: count(r["taxCount"]), reporting: decimal(r["reporting"]), converted: count(r["converted"]),
    });
  }
  const series: IncomeSeriesRow[] = [];
  for (const r of list(row["series"])) {
    const nature = r["nature"];
    const bucket = text(r["bucket"]);
    if (!isIncomeNature(nature) || !bucket) continue;
    series.push({
      bucket, nature, currency: text(r["currency"]), confirmed: r["confirmed"] === true, amount: decimal(r["amount"]),
      count: count(r["count"]), unknown: count(r["unknown"]),
    });
  }
  const sources: IncomeSource[] = list(row["sources"]).map((r) => ({
    id: String(r["id"]), sourceType: String(r["sourceType"]), name: String(r["name"]), active: r["active"] === true,
  }));
  const categories: IncomeCategory[] = list(row["categories"]).map((r) => ({ id: String(r["id"]), name: String(r["name"]), active: r["active"] === true }));
  const connections: IncomeConnection[] = list(row["connections"]).map((r) => ({
    key: String(r["key"]), sourceId: text(r["sourceId"]), captureMode: String(r["captureMode"]), historyMode: String(r["historyMode"]),
    historyDoneAt: text(r["historyDoneAt"]), lastRecordedAt: text(r["lastRecordedAt"]), lastError: text(r["lastError"]),
    lastErrorAt: text(r["lastErrorAt"]), waiting: count(r["waiting"]),
  }));
  const period = row["period"];
  const from = text(row["from"]);
  const to = text(row["to"]);
  if (!isIncomePeriod(period) || !from || !to) throw new Error("unavailable");
  return {
    rights, period, from, to, today: text(row["today"]) ?? to, byDay: row["byDay"] === true,
    timeZone: String(row["timeZone"]), reportingCurrency: String(row["reportingCurrency"]),
    importsEnabled: row["importsEnabled"] === true, ready: row["ready"] === true,
    rows, series, sources, categories, connections,
  };
}

export async function incomeRecords(actor: string, query: IncomeRecordsQuery, pageSize = 25): Promise<IncomeRecordsPage> {
  const db = await service();
  const row = answer(await db.rpc("accounting_income_records", {
    p_actor: actor, p_from: query.from, p_to: query.to,
    p_filter: { nature: query.nature, origin: query.origin, sourceId: query.sourceId, categoryId: query.categoryId, currency: query.currency },
    p_before_at: query.before?.at ?? null, p_before_id: query.before?.id ?? null, p_limit: pageSize,
  }));
  const limit = count(row["limit"]) || pageSize;
  const rows: IncomeRecord[] = [];
  for (const r of list(row["rows"]).slice(0, limit)) {
    const nature = r["nature"];
    const occurredAt = text(r["occurredAt"]);
    if (!isIncomeNature(nature) || !occurredAt) continue;
    rows.push({
      id: String(r["id"]), nature, amount: decimal(r["amount"]), currency: text(r["currency"]), taxAmount: decimal(r["taxAmount"]),
      occurredAt, origin: String(r["origin"]), confirmation: String(r["confirmation"]), sourceId: text(r["sourceId"]),
      categoryId: text(r["categoryId"]), sourceRef: text(r["sourceRef"]), note: text(r["note"]), reason: text(r["reason"]),
      isVoid: r["isVoid"] === true, correctsId: text(r["correctsId"]), correctedBy: text(r["correctedBy"]),
      relatesTo: text(r["relatesTo"]), customerId: text(r["customerId"]), createdAt: text(r["createdAt"]) ?? occurredAt,
      createdBy: text(r["createdBy"]),
    });
  }
  return { rows, more: row["more"] === true, timeZone: String(row["timeZone"]) };
}

const entryValue = (e: Omit<IncomeEntry, "clientKey">) => ({
  sourceId: e.sourceId, categoryId: e.categoryId, amount: e.amount, currency: e.currency, date: e.date, reference: e.reference, note: e.note,
});
/** Records money received outside the automatic payment systems. The same form key gives the same record. */
export async function addIncome(actor: string, entry: IncomeEntry): Promise<AccountingSave> {
  const db = await service();
  return saved(await db.rpc("accounting_income_add", { p_actor: actor, p_value: { ...entryValue(entry), clientKey: entry.clientKey } }));
}
/** Corrects or cancels a manual income record through a new linked record; the original stays. */
export async function correctIncome(actor: string, value: IncomeCorrection): Promise<AccountingSave> {
  if (value.action === "replace" && !value.entry) return { ok: false, code: "invalid" };
  const db = await service();
  return saved(await db.rpc("accounting_income_correct", {
    p_actor: actor, p_record: value.recordId,
    p_value: { ...(value.action === "replace" && value.entry ? entryValue(value.entry) : {}), action: value.action, reason: value.reason },
  }));
}
/** One bounded step of preparing the totals for the accounting time zone. */
export async function prepareTotals(actor: string): Promise<TotalsStep> {
  const db = await service();
  const result = await db.rpc("accounting_totals_prepare", { p_actor: actor, p_limit: 500 });
  if (result.error || !result.data || typeof result.data !== "object") return { ok: false, code: "failed" };
  const row = result.data as Raw;
  return row["ok"] === true ? { ok: true, done: row["done"] === true } : { ok: false, code: text(row["error"]) ?? "failed" };
}

/**
 * Records waiting payment events, a bounded number per call. Refused by the database while automatic
 * recording is locked off. Nothing calls this on a schedule: a schedule needs the owner's authorization.
 */
export async function processAccountingCapture(): Promise<{ ok: boolean; recorded: number; failed: number; code?: string }> {
  const db = await service();
  const result = await db.rpc("accounting_capture_process", { p_limit: 100 });
  if (result.error || !result.data || typeof result.data !== "object") return { ok: false, recorded: 0, failed: 0, code: "failed" };
  const row = result.data as Raw;
  if (row["ok"] !== true) return { ok: false, recorded: 0, failed: 0, code: text(row["error"]) ?? "failed" };
  return { ok: true, recorded: count(row["recorded"]), failed: count(row["failed"]) };
}

