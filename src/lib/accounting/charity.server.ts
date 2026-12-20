// Project Joy Accounting, Charity Accounting, server side (Order 35.3). Reached only through
// charity.functions.ts. The JOY Charity Donation Box is read through accounting database functions that
// check the accounting right themselves: an accountant sees credit totals, collections and confirmations
// without any right in Charity Management, and never a donor. Nothing there is written; no bank is contacted.
import { isIncomePeriod } from "./income";
import type {
  CharityCorrection, CharityData, CharityDonated, CharityQuery, CharityState, CharityTransferEntry, CharityTransfersQuery,
  CollectionConfirmation, CollectionRow, CollectionsPage, CreditCount, TransferDetails, TransferRecord, TransferTotal, TransfersPage,
} from "./charity";
import { COLLECTIONS_PAGE_SIZE } from "./charity";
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
const decimal = (v: unknown): string | null => (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v) ? v : null);
const list = (v: unknown): Raw[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Raw[]) : []);
const object = (v: unknown): Raw => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : {});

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
/** An equivalent the database could not state is a failure of the read, never a silent zero. */
const equivalent = (v: unknown): string => {
  const d = decimal(v);
  if (d === null) throw new Error("unavailable");
  return d;
};
const credits = (v: unknown): CreditCount => {
  const r = object(v);
  return { credits: count(r["credits"]), count: count(r["count"]) };
};
const totals = (v: unknown): TransferTotal[] => list(v).map((r) => ({
  currency: text(r["currency"]) ?? "", amount: decimal(r["amount"]), count: count(r["count"]), unknown: count(r["unknown"]),
  reporting: decimal(r["reporting"]), converted: count(r["converted"]),
}));

export async function charityData(actor: string, rights: AccountingRights, query: CharityQuery): Promise<CharityData> {
  const db = await service();
  const row = answer(await db.rpc("accounting_charity_summary", {
    p_actor: actor, p_period: query.period, p_from: query.period === "custom" ? query.from : null,
    p_to: query.period === "custom" ? query.to : null,
  }));
  const s = object(row["state"]);
  const state: CharityState = {
    totalCredits: count(s["totalCredits"]), totalEquivalent: equivalent(s["totalEquivalent"]),
    currentCredits: count(s["currentCredits"]), currentEquivalent: equivalent(s["currentEquivalent"]),
    completedCredits: count(s["completedCredits"]), completedEquivalent: equivalent(s["completedEquivalent"]),
    completedCount: count(s["completedCount"]), awaitingCredits: count(s["awaitingCredits"]), confirmedCredits: count(s["confirmedCredits"]),
  };
  const d = object(row["donated"]);
  const donated: CharityDonated = {
    credits: count(d["credits"]), equivalent: equivalent(d["equivalent"]), count: count(d["count"]),
    rateMin: decimal(d["rateMin"]), rateMax: decimal(d["rateMax"]),
  };
  const a = object(row["attention"]);
  const period = row["period"];
  const from = text(row["from"]);
  const to = text(row["to"]);
  if (!isIncomePeriod(period) || !from || !to) throw new Error("unavailable");
  return {
    rights, period, from, to, today: text(row["today"]) ?? to, timeZone: String(row["timeZone"]),
    reportingCurrency: String(row["reportingCurrency"]), ready: row["ready"] === true, state, donated,
    confirmed: credits(row["confirmed"]), corrected: credits(row["corrected"]),
    transfers: totals(row["transfers"]), lifetime: totals(row["lifetime"]),
    allocated: list(row["allocated"]).flatMap((r) => {
      const amount = decimal(r["amount"]);
      const currency = text(r["currency"]);
      return amount !== null && currency ? [{ currency, amount }] : [];
    }),
    attention: {
      affected: count(a["affected"]), confirmedWithoutTransfer: count(a["confirmedWithoutTransfer"]),
      transferWithoutConfirmation: count(a["transferWithoutConfirmation"]),
    },
    foundations: list(row["sources"]).map((r) => ({ id: String(r["id"]), name: String(r["name"]), active: r["active"] === true })),
  };
}

export async function charityCollections(actor: string, page: number, search: string | null = null): Promise<CollectionsPage> {
  const db = await service();
  const row = answer(await db.rpc("accounting_charity_collections", {
    p_actor: actor, p_limit: COLLECTIONS_PAGE_SIZE, p_offset: (page - 1) * COLLECTIONS_PAGE_SIZE, p_search: search,
  }));
  const rows: CollectionRow[] = list(row["rows"]).map((r) => ({
    id: String(r["id"]), number: count(r["number"]), status: String(r["status"]), collectedCredits: count(r["collectedCredits"]),
    equivalent: equivalent(r["equivalent"]), transferredCredits: count(r["transferredCredits"]), closedAt: text(r["closedAt"]),
    confirmations: list(r["confirmations"]).map((k): CollectionConfirmation => ({
      id: String(k["id"]), credits: count(k["credits"]), confirmedAt: String(k["confirmedAt"]), reportId: String(k["reportId"]),
      reportPublished: k["reportPublished"] === true, foundation: text(k["foundation"]), correctedAt: text(k["correctedAt"]),
      linked: count(k["linked"]),
    })),
    money: list(r["money"]).flatMap((m) => {
      const amount = decimal(m["amount"]);
      const currency = text(m["currency"]);
      return amount !== null && currency ? [{ currency, amount, count: count(m["count"]) }] : [];
    }),
  }));
  return { rows, total: count(row["total"]), limit: count(row["limit"]) || COLLECTIONS_PAGE_SIZE, offset: count(row["offset"]) };
}

function detailsOf(v: unknown): TransferDetails | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const r = v as Raw;
  return {
    country: text(r["country"]), purpose: String(r["purpose"] ?? ""), documentRef: text(r["documentRef"]),
    allocations: list(r["allocations"]).flatMap((a) => {
      const amount = decimal(a["amount"]);
      return amount === null ? [] : [{ collectionId: String(a["collectionId"]), number: count(a["number"]), amount }];
    }),
    confirmations: list(r["confirmations"]).map((k) => ({
      id: String(k["id"]), collectionId: String(k["collectionId"]), number: count(k["number"]), credits: count(k["credits"]),
      confirmedAt: String(k["confirmedAt"]), reportId: String(k["reportId"]), correctedAt: text(k["correctedAt"]),
    })),
  };
}
export async function charityTransfers(actor: string, query: CharityTransfersQuery, pageSize = 25): Promise<TransfersPage> {
  const db = await service();
  const row = answer(await db.rpc("accounting_charity_transfers", {
    p_actor: actor, p_from: query.from, p_to: query.to, p_filter: { sourceId: query.sourceId, collectionId: query.collectionId },
    p_before_at: query.before?.at ?? null, p_before_id: query.before?.id ?? null, p_limit: pageSize,
  }));
  const limit = count(row["limit"]) || pageSize;
  const rows: TransferRecord[] = [];
  for (const r of list(row["rows"]).slice(0, limit)) {
    const occurredAt = text(r["occurredAt"]);
    if (!occurredAt) continue;
    rows.push({
      id: String(r["id"]), amount: decimal(r["amount"]), currency: text(r["currency"]), occurredAt, sourceId: text(r["sourceId"]),
      sourceRef: text(r["sourceRef"]), note: text(r["note"]), reason: text(r["reason"]), isVoid: r["isVoid"] === true,
      correctsId: text(r["correctsId"]), correctedBy: text(r["correctedBy"]), createdAt: text(r["createdAt"]) ?? occurredAt,
      createdBy: text(r["createdBy"]), details: detailsOf(r["details"]),
    });
  }
  return { rows, more: row["more"] === true, timeZone: String(row["timeZone"]) };
}

export async function addCharityTransfer(actor: string, e: CharityTransferEntry): Promise<AccountingSave> {
  const db = await service();
  return saved(await db.rpc("accounting_charity_transfer_add", { p_actor: actor, p_value: e }));
}
export async function correctCharityTransfer(actor: string, c: CharityCorrection): Promise<AccountingSave> {
  if (c.action === "replace" && !c.entry) return { ok: false, code: "invalid" };
  const db = await service();
  return saved(await db.rpc("accounting_charity_transfer_correct", {
    p_actor: actor, p_record: c.recordId, p_value: { ...(c.action === "replace" ? c.entry : {}), action: c.action, reason: c.reason },
  }));
}
