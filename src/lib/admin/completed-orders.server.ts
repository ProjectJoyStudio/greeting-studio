// Record-only shared policy. Callers must already have full-administrator authorization.
// No signing, provider probes, writes, or cross-request caches.
import type { CustomerProducts } from "./customers";
type Row = Record<string, unknown>;
// Existing admin registers are not all represented in the generated client types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
export type CompletedProduct = keyof CustomerProducts;
export interface CompletedOrder { ownerId: string; product: CompletedProduct; projectKey: string; evidence: string[] }
export interface LiveCompletionRow { userId: string; key: string; finalized: number; firstDeliveredAt: string | null }
const text = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const dated = (v: unknown): v is string => text(v) && Number.isFinite(Date.parse(v));
const record = (v: unknown): Row => v && typeof v === "object" && !Array.isArray(v) ? v as Row : {};
const sessionKey = (r: Row, field: string): string | null => text(r["user_id"]) && text(r[field]) ? `${r["user_id"]}|${r[field]}` : null;

/** One owner/product/project; multiple trustworthy receipts only add evidence, not orders. */
export function mergeCompletedOrders(rows: CompletedOrder[]): CompletedOrder[] {
  const found = new Map<string, CompletedOrder>();
  for (const row of rows) {
    const key = JSON.stringify([row.ownerId, row.product, row.projectKey]);
    const previous = found.get(key);
    if (previous) previous.evidence = [...new Set([...previous.evidence, ...row.evidence])];
    else found.set(key, { ...row, evidence: [...row.evidence] });
  }
  return [...found.values()];
}

export function completedCreateCards(sessions: Row[], cards: Row[], films: Row[], legacy: Row[]): CompletedOrder[] {
  const out: CompletedOrder[] = [];
  const byCard = new Map(cards.filter(c => text(c["id"])).map(c => [String(c["id"]), c]));
  const bySession = new Map(sessions.filter(s => text(s["id"])).map(s => [String(s["id"]), s]));
  const linked = new Set(sessions.filter(s => text(s["free_order_id"])).map(s => String(s["free_order_id"])));
  // Resolve derived variants before their own session: a variant cannot create another order.
  // Cyclic historical links use a deterministic identity, never traversal order.
  const cardKey = (card: Row): string | null => {
    if (!text(card["id"]) || !text(card["user_id"])) return null;
    let current = card;
    const visited = new Map<string, Row>();
    while (true) {
      const id = String(current["id"]);
      if (visited.has(id)) {
        const keys = [...visited.keys()];
        const cycle = keys.slice(keys.indexOf(id)).sort()[0];
        return `card|${card["user_id"]}|${cycle}`;
      }
      visited.set(id, current);
      const source = byCard.get(String(current["source_card_id"] ?? ""));
      if (!source || source["user_id"] !== card["user_id"]) break;
      current = source;
    }
    return sessionKey(current, "attempt_session_key") ?? `card|${card["user_id"]}|${current["id"]}`;
  };
  const add = (owner: unknown, key: string | null, evidence: string, product: CompletedProduct = "cards") => {
    if (text(owner) && key) out.push({ ownerId: owner, product, projectKey: key, evidence: [evidence] });
  };
  for (const session of sessions) {
    const key = sessionKey(session, "session_key");
    const receipt = record(session["delivery_snapshot"]);
    const card = byCard.get(String(receipt["cardId"] ?? ""));
    const owned = card && card["user_id"] === session["user_id"] && sessionKey(card, "attempt_session_key") === key;
    const historical = !card && dated(session["completed_at"]) && session["delivered_card_id"] === receipt["cardId"];
    const identity = owned && card ? cardKey(card) : key;
    if (receipt["format"] === "image/png" && text(receipt["bucket"]) && text(receipt["path"]) && text(receipt["cardId"]) && (owned || historical)) {
      add(session["user_id"], identity, "pinned_png_receipt");
    }
    // A dated delivery paired with its exact owner/project variant survives normal cleanup.
    const delivered = byCard.get(String(session["delivered_card_id"] ?? ""));
    if (dated(session["completed_at"]) && delivered && delivered["user_id"] === session["user_id"] && sessionKey(delivered, "attempt_session_key") === key) {
      add(session["user_id"], cardKey(delivered), "session_delivery_record");
    }
  }
  for (const card of cards) {
    const key = cardKey(card);
    // Delivery is a server-recorded handoff, not a current-file existence claim. No
    // file pointer is required after cleanup; unknown status/dates alone are excluded.
    const delivery = dated(card["delivered_at"]) && (!text(card["deleted_at"])
      || (dated(card["deleted_at"]) && Date.parse(card["delivered_at"]) <= Date.parse(card["deleted_at"])));
    if (delivery) add(card["user_id"], key, "historical_card_delivery");
    const finalFile = text(card["delivered_final_storage_path"]) || text(card["final_storage_path"]);
    const retention = dated(card["retention_started_at"]) && (!text(card["deleted_at"])
      || (dated(card["deleted_at"]) && Date.parse(card["retention_started_at"]) < Date.parse(card["deleted_at"])));
    // Retention alone may originate from deletion; retain the previous stricter
    // fallback only with a composed result and saved/delivered lifecycle status.
    if (finalFile && retention && ["saved", "delivered"].includes(String(card["status"]))) add(card["user_id"], key, "composed_result_pre_deletion_retention");
  }
  for (const film of films) {
    const session = bySession.get(String(film["order_id"] ?? ""));
    if (!session || film["owner_user_id"] !== session["user_id"]) continue;
    if (["ready", "delivered"].includes(String(film["status"])) && dated(film["completed_at"]) && text(film["output_key"]) && text(film["sha256"]) && Number(film["size_bytes"]) > 0) {
      const card = byCard.get(String(session["card_id"] ?? ""));
      add(session["user_id"], card && card["user_id"] === session["user_id"] ? cardKey(card) : sessionKey(session, "session_key"), "verified_mp4_result");
    }
  }
  for (const order of legacy) {
    if (!linked.has(String(order["id"])) && order["status"] === "completed" && dated(order["completed_at"]) && text(order["id"])) add(order["user_id"], order["id"], "legacy_completed_record", "other");
  }
  return mergeCompletedOrders(out);
}

export function completedPvg(projects: Row[], films: Row[]): CompletedOrder[] {
  const out: CompletedOrder[] = [];
  const byId = new Map(projects.filter(p => text(p["id"]) && text(p["user_id"])).map(p => [String(p["id"]), p]));
  const add = (p: Row, evidence: string) => out.push({ ownerId: String(p["user_id"]), product: "video" as const, projectKey: String(p["id"]), evidence: [evidence] });
  for (const p of byId.values()) if (p["status"] === "completed" || dated(p["delivered_at"]) || p["status_before_delete"] === "completed") add(p, "project_completion_history");
  for (const film of films) {
    const p = byId.get(String(film["project_id"]));
    if (!p || film["user_id"] !== p["user_id"]) continue;
    const historical = text(p["deleted_at"]) || p["permanently_deleted"] === true;
    if (film["status"] === "ready" && dated(film["completed_at"]) && (text(film["storage_path"]) || historical)) add(p, "finished_film_record");
  }
  return mergeCompletedOrders(out);
}
export function completedLive(rows: LiveCompletionRow[]): CompletedOrder[] {
  return mergeCompletedOrders(rows.filter(r => r.finalized > 0 || dated(r.firstDeliveredAt)).map(r => ({ ownerId: r.userId, product: "live", projectKey: r.key, evidence: [r.finalized > 0 ? "recorded_finalization" : "historical_delivery"] })));
}
export function completedBooks(rows: Row[]): CompletedOrder[] {
  return mergeCompletedOrders(rows.filter(r => r["status"] === "completed" && text(r["id"]) && text(r["user_id"])).map(r => ({ ownerId: String(r["user_id"]), product: "books", projectKey: String(r["id"]), evidence: ["completed_book_record"] })));
}
export function ownerCompletedCounts(rows: CompletedOrder[], ownerId: string): Record<CompletedProduct, number> {
  const counts = { cards: 0, live: 0, video: 0, books: 0, other: 0 };
  for (const r of rows) if (r.ownerId === ownerId) counts[r.product] += 1;
  return counts;
}

/** Shared full-package completion source; compact identifiers only, never per-card financial copies. */
export async function readCompletedCardPackages(db: Db, owners?: string[]): Promise<CompletedOrder[]> {
  const out: CompletedOrder[] = [];
  for (let offset=0;;) {
    let query = db.from("admin_create_card_summaries").select("key,user_id").or("status.eq.completed,and(status.eq.expired,completed_at.not.is.null)").order("key").range(offset,offset+499);
    if (owners) query = query.in("user_id",owners);
    const result = await query;
    if (result.error || !Array.isArray(result.data)) throw new Error("unavailable");
    if (!result.data.length) return out;
    for (const row of result.data as Array<{key:string;user_id:string}>) out.push({ownerId:row.user_id,product:"cards",projectKey:row.key,evidence:["completed_package_lifecycle"]});
    offset += result.data.length;
  }
}

/** One scoped read for the displayed account page (or details), not a full scan per row. */
export async function readCompletedOrders(db: Db, owners: string[]): Promise<CompletedOrder[]> {
  if (!owners.length) return [];
  const read = async (table: string, columns: string, ownerColumn = "user_id"): Promise<Row[]> => {
    const out: Row[] = [];
    for (let offset = 0; ; ) {
      const { data, error } = await db.from(table).select(columns).in(ownerColumn, owners).order("id").range(offset, offset + 499);
      if (error || !Array.isArray(data)) throw new Error("unavailable");
      if (!data.length) return out;
      out.push(...data as Row[]);
      offset += data.length;
    }
  };
  // Sequential bounded reads avoid a >6-fetch fan-out in the deployed runtime.
  const sessions = await read("user_card_attempt_sessions", "id,user_id,free_order_id");
  const legacy = await read("orders", "id,user_id,status,completed_at");
  const linked = new Set(sessions.map(s => String(s["free_order_id"] ?? "")));
  const out = await readCompletedCardPackages(db,owners);
  out.push(...completedCreateCards([],[],[],legacy.filter(row => !linked.has(String(row["id"])))));
  const projects = await read("pvg_projects", "id,user_id,status,status_before_delete,delivered_at,deleted_at,permanently_deleted");
  out.push(...completedPvg(projects, await read("pvg_videos", "id,project_id,user_id,status,completed_at,storage_path")));
  out.push(...completedBooks(await read("memory_book_projects", "id,user_id,status")));
  const { searchLiveOrders } = await import("./live-orders/orders.server");
  for (const owner of owners) {
    let seen = 0;
    let expected: number | null = null;
    for (let page = 0; ; page++) {
      const result = await searchLiveOrders({ field: "user", value: owner, stage: null, page });
      if (expected === null) expected = result.total;
      if (expected !== result.total) throw new Error("unavailable");
      out.push(...completedLive(result.rows));
      seen += result.rows.length;
      if (seen >= expected) break;
      if (!result.rows.length) throw new Error("unavailable");
    }
  }
  return mergeCompletedOrders(out);
}
