// Admin → Overview, server side. Every figure comes from an existing order register, the authentication
// account list, confirmed credit purchases, or Accounting's own summaries. Nothing is written or consolidated.

import type { AdminMoneyMetric, AdminOverviewData } from "./overview";
import { completedCreateCards, completedLive, completedPvg, completedBooks, mergeCompletedOrders, type CompletedOrder } from "./completed-orders.server";

// The project's typed client does not expose PostgREST's aggregate select syntax.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;
type Row = Record<string, unknown>;
type Pair = { active: number | null; completed: number | null };
type OrderPair = Pair & { entries: CompletedOrder[] };

async function service(): Promise<Loose> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

async function counted(query: PromiseLike<{ count: number | null; error: unknown }>): Promise<number> {
  const { count, error } = await query;
  if (error || typeof count !== "number") throw new Error("unavailable");
  return count;
}

/** Reads plain rows in stable pages; grouped selects are deliberately not used. */
async function pagedRows(db: Loose, table: string, columns: string, order: string[], filter?: (query: Loose) => Loose): Promise<Row[]> {
  const out: Row[] = [];
  for (let from = 0; ; from += 1000) {
    let query = db.from(table).select(columns);
    if (filter) query = filter(query);
    for (const column of order) query = query.order(column);
    const { data, error } = await query.range(from, from + 999);
    if (error) throw new Error("unavailable");
    const rows = (data ?? []) as Row[];
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

const key = (row: Row, session = "session_key"): string | null => {
  const user = row["user_id"];
  const attempt = row[session];
  return typeof user === "string" && typeof attempt === "string" ? `${user}|${attempt}` : null;
};

const present = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const record = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
const positive = (value: unknown) => Number(value ?? 0) > 0;

/** Preserved Order 47.1 classification used ONLY for Active Orders. Completed totals now use the shared policy. */
export function countCreateCardRecords(sessions: Row[], cards: Row[], drafts: Row[], activity: Row[], films: Row[], legacy: Row[]): Pair {
  type Order = { meaningful: boolean; completed: boolean; open: boolean; closed: boolean };
  const orders = new Map<string, Order>();
  const ensure = (id: string): Order => {
    const existing = orders.get(id);
    if (existing) return existing;
    const order = { meaningful: false, completed: false, open: false, closed: false };
    orders.set(id, order);
    return order;
  };
  const cardById = new Map(cards.filter(c => present(c["id"])).map(c => [String(c["id"]), c]));
  // Legacy derived cards belong to their source project, even without a session key.
  const cardKey = (card: Row, seen = new Set<string>()): string | null => {
    const session = key(card, "attempt_session_key");
    if (session) return session;
    if (!present(card["id"]) || !present(card["user_id"])) return null;
    const id = String(card["id"]);
    if (seen.has(id)) return `card|${card["user_id"]}|${id}`;
    seen.add(id);
    const source = cardById.get(String(card["source_card_id"] ?? ""));
    if (source && source["user_id"] === card["user_id"]) return cardKey(source, seen);
    return `card|${card["user_id"]}|${id}`;
  };
  const sessionById = new Map<string, Row>();
  const linkedLegacy = new Set<string>();
  for (const session of sessions) {
    if (present(session["free_order_id"])) linkedLegacy.add(session["free_order_id"]);
    if (present(session["id"])) sessionById.set(session["id"], session);
    const id = key(session);
    if (!id) continue;
    const order = ensure(id);
    order.closed ||= present(session["closed_at"]);
    order.meaningful ||= ["attempts_used", "extra_packs", "paid_attempts", "paid_credits"].some(field => positive(session[field]))
      || session["free_grant"] === true || present(session["free_order_id"]) || present(session["card_id"])
      || present(session["completed_at"]) || present(session["delivered_card_id"]);
    order.open ||= !present(session["closed_at"]);
    // This server-owned snapshot pins an already composed, stored PNG, before delivery.
    // A bare current final_storage_path (even on a saved card) is NOT such a receipt.
    const receipt = record(session["delivery_snapshot"]);
    const card = cardById.get(String(receipt["cardId"] ?? ""));
    const owned = card && card["user_id"] === session["user_id"] && key(card, "attempt_session_key") === id;
    const historical = present(session["completed_at"]) && session["delivered_card_id"] === receipt["cardId"];
    if (receipt["format"] === "image/png" && present(receipt["bucket"]) && present(receipt["path"]) && present(receipt["cardId"]) && (owned || historical)) {
      order.completed = true;
      order.meaningful = true;
    }
  }
  for (const row of activity) {
    const id = key(row);
    if (id) ensure(id).meaningful = true; // Real reservation or generation log, including failure/uncertainty.
  }
  for (const card of cards) {
    const id = cardKey(card);
    if (!id) continue;
    const order = ensure(id);
    order.meaningful = true;
    order.open ||= !present(card["deleted_at"]) && !present(card["permanently_deleted_at"]);
    const finalFile = present(card["delivered_final_storage_path"]) || present(card["final_storage_path"]);
    const retention = present(card["retention_started_at"]) && (!present(card["deleted_at"])
      || Date.parse(card["retention_started_at"]) < Date.parse(card["deleted_at"]));
    // Preserve legacy recorded completion anchors only alongside an actual composed result.
    // Do not infer completion from generated/saved status or a file pointer alone.
    order.completed ||= finalFile && (present(card["delivered_at"])
      || (retention && (card["status"] === "saved" || card["status"] === "delivered")));
  }
  for (const draft of drafts) {
    if (present(draft["deleted_at"]) || present(draft["permanently_deleted_at"])) continue;
    const source = cardById.get(String(draft["restored_to_card_id"] ?? draft["source_card_id"] ?? ""));
    const id = source && source["user_id"] === draft["user_id"] ? cardKey(source)
      : key(draft, "source_session_key") ?? (present(draft["id"]) ? `draft|${draft["id"]}` : null);
    if (!id) continue;
    const order = ensure(id);
    order.meaningful = true;
    order.open = true;
  }
  for (const film of films) {
    const session = sessionById.get(String(film["order_id"] ?? ""));
    const id = session ? key(session) : null;
    if (!id || film["owner_user_id"] !== session?.["user_id"]) continue;
    const order = ensure(id);
    order.meaningful = true;
    // MP4 jobs store immutable output keys and a server-verified checksum/size.
    if (["ready", "delivered"].includes(String(film["status"])) && present(film["completed_at"])
      && present(film["output_key"]) && present(film["sha256"]) && positive(film["size_bytes"])) order.completed = true;
  }
  let active = 0;
  let completed = 0;
  for (const order of orders.values()) {
    if (order.completed) completed += 1;
    else if (order.meaningful && order.open && !order.closed) active += 1;
  }
  for (const row of legacy) {
    if (linkedLegacy.has(String(row["id"]))) continue;
    if (["draft", "awaiting_payment", "paid", "queued", "processing", "review"].includes(String(row["status"]))) active += 1;
    if (row["status"] === "completed" && present(row["completed_at"])) completed += 1;
  }
  return { active, completed };
}

async function createCardOrders(db: Loose): Promise<OrderPair> {
  const [sessions, cards, drafts, reservations, logs, films, legacy] = await Promise.all([
    pagedRows(db, "user_card_attempt_sessions", "id,user_id,session_key,attempts_used,extra_packs,paid_attempts,paid_credits,free_grant,free_order_id,card_id,closed_at,completed_at,delivered_card_id,delivery_snapshot", ["id"]),
    pagedRows(db, "user_greeting_cards", "id,user_id,attempt_session_key,source_card_id,status,deleted_at,permanently_deleted_at,delivered_at,retention_started_at,final_storage_path,delivered_final_storage_path", ["id"]),
    pagedRows(db, "user_card_drafts", "id,user_id,source_session_key,source_card_id,restored_to_card_id,deleted_at,permanently_deleted_at", ["id"]),
    pagedRows(db, "image_attempt_reservations", "id,user_id,session_key", ["id"], query => query.eq("product", "create_card")),
    pagedRows(db, "create_card_generation_log", "id,user_id,session_key", ["id"]),
    pagedRows(db, "create_card_mp4_jobs", "id,order_id,owner_user_id,status,completed_at,output_key,sha256,size_bytes", ["id"]),
    pagedRows(db, "orders", "id,user_id,status,completed_at", ["id"]),
  ]);
  const original = countCreateCardRecords(sessions, cards, drafts, [...reservations, ...logs], films, legacy);
  const entries = completedCreateCards(sessions, cards, films, legacy);
  return { active: original.active, completed: entries.length, entries };
}

/** Page the existing stage source without signing media or changing product status rules. */
async function stageRows<T>(read: (page: number) => Promise<{ rows: T[]; total: number }>): Promise<T[]> {
  const rows: T[] = [];
  let expected: number | null = null;
  for (let page = 0; ; page += 1) {
    const result = await read(page);
    if (expected === null) expected = result.total;
    if (result.total !== expected) throw new Error("unavailable");
    rows.push(...result.rows);
    if (rows.length >= expected) return rows;
    if (result.rows.length === 0) throw new Error("unavailable");
  }
}

export function countLiveOverviewRows(rows: Array<{ userId: string; key: string; stage: string; finalized: number; firstDeliveredAt: string | null }>): Pair {
  const unique = new Map(rows.map(row => [`${row.userId}|${row.key}`, row]));
  let active = 0;
  let completed = 0;
  for (const row of unique.values()) {
    // Completion precedes urgency: a later generating variant cannot unfinish a project.
    if (row.finalized > 0 || row.firstDeliveredAt !== null) completed += 1;
    else if (["draft", "generating", "generated"].includes(row.stage)) active += 1;
  }
  return { active, completed };
}

async function liveCardOrders(userId: string): Promise<OrderPair> {
  const { requireLive, searchLiveOrders } = await import("./live-orders/orders.server");
  await requireLive(userId, "live_view");
  const rows = await stageRows(page => searchLiveOrders({ field: null, value: "", stage: null, page }));
  const entries = completedLive(rows);
  return { active: countLiveOverviewRows(rows).active, completed: entries.length, entries };
}

export function countPvgOverviewRows(projects: Row[], films: Row[], unfinished: Array<{ id: string; stage: string }>): Pair {
  const byId = new Map(projects.filter(p => present(p["id"])).map(p => [String(p["id"]), p]));
  const completed = new Set<string>();
  for (const project of projects) {
    // Existing project-level completion/delivery history remains valid after media retirement.
    if (project["status"] === "completed" || present(project["delivered_at"]) || project["status_before_delete"] === "completed") completed.add(String(project["id"]));
  }
  for (const film of films) {
    const project = byId.get(String(film["project_id"]));
    if (!project || film["user_id"] !== project["user_id"]) continue;
    const historical = present(project["deleted_at"]) || project["permanently_deleted"] === true;
    // ready + completed_at are written only after final storage. Historical cleanup clears
    // pointers, not this success record; no physical-existence claim or delivery is inferred.
    if (film["status"] === "ready" && present(film["completed_at"]) && (present(film["storage_path"]) || historical)) completed.add(String(project["id"]));
  }
  const active = new Set(unfinished.filter(row => {
    const project = byId.get(row.id);
    return project && !present(project["deleted_at"]) && project["permanently_deleted"] !== true
      && row.stage !== "failed" && !completed.has(row.id);
  }).map(row => row.id));
  return { active: active.size, completed: completed.size };
}

async function videoGreetingOrders(userId: string): Promise<OrderPair> {
  const { requirePvg, searchPvgProjects } = await import("./pvg-projects/projects.server");
  await requirePvg(userId, "pvg_view");
  const db = await service();
  const [projects, films, unfinished] = await Promise.all([
    pagedRows(db, "pvg_projects", "id,user_id,status,status_before_delete,delivered_at,deleted_at,permanently_deleted", ["id"]),
    pagedRows(db, "pvg_videos", "id,project_id,user_id,status,completed_at,storage_path", ["id"], query => query.eq("status", "ready").not("completed_at", "is", null)),
    stageRows(page => searchPvgProjects({ field: null, value: "", stage: "unfinished", page })),
  ]);
  const entries = completedPvg(projects, films);
  return { active: countPvgOverviewRows(projects, films, unfinished).active, completed: entries.length, entries };
}

async function memoryBookOrders(db: Loose): Promise<OrderPair> {
  const [active, completed] = await Promise.all([
    counted(db.from("memory_book_projects").select("id", { count: "exact", head: true })
      .eq("status", "active").gt("expires_at", new Date().toISOString())),
    pagedRows(db, "memory_book_projects", "id,user_id,status", ["id"], query => query.eq("status", "completed")),
  ]);
  const entries = completedBooks(completed);
  return { active, completed: entries.length, entries };
}

async function orderTotals(userId: string): Promise<OrderPair> {
  const db = await service();
  const [cards, live, videos, books] = await Promise.all([
    createCardOrders(db), liveCardOrders(userId), videoGreetingOrders(userId), memoryBookOrders(db),
  ]);
  const sum = (values: Array<number | null>): number | null => values.some((value) => value === null)
    ? null : (values as number[]).reduce((total, value) => total + value, 0);
  const entries = mergeCompletedOrders([...cards.entries, ...live.entries, ...videos.entries, ...books.entries]);
  return { active: sum([cards.active, live.active, videos.active, books.active]), completed: entries.length, entries };
}

/** Counts actual authentication accounts, following the provider's pages until the last one. */
async function registeredUsers(): Promise<Set<string>> {
  const db = await service();
  const ids = new Set<string>();
  for (let page = 1; ; page += 1) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error || !data) throw new Error("unavailable");
    const users = data.users ?? [];
    for (const user of users) ids.add(String(user.id));
    if (users.length < 1000) return ids;
  }
}

/** Only a paid purchase with its confirmation timestamp counts; its separately recorded gift credits do not. */
async function creditsSold(): Promise<number> {
  const db = await service();
  const rows = await pagedRows(db, "credit_purchase_orders", "id,credits", ["id"], (query) => query
    .eq("status", "paid").not("confirmed_at", "is", null));
  return rows.reduce((sum, row) => sum + Number(row["credits"] ?? 0), 0);
}

const money = (amounts: AdminMoneyMetric["amounts"], zeroCurrency: string): AdminMoneyMetric => ({ amounts, zeroCurrency });

/** Accounting supplies the figures and their completeness; this page never totals accounting records itself. */
async function financialTotals(userId: string): Promise<{ revenue: AdminMoneyMetric | null; costs: AdminMoneyMetric | null }> {
  const [{ accountingRights }, { financialsData }, { buildOverview }, { addAmounts }] = await Promise.all([
    import("../accounting/accounting.server"), import("../accounting/overview.server"),
    import("../accounting/overview"), import("../accounting/income"),
  ]);
  const rights = await accountingRights(userId);
  const to = new Date();
  const from = new Date(to);
  from.setUTCDate(from.getUTCDate() - 3660);
  const data = await financialsData(userId, rights, {
    // Accounting accepts a custom span of at most 3,660 days.
    period: "custom", from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10), compare: false, purpose: "report",
  });
  const view = buildOverview(data);

  let revenue: AdminMoneyMetric | null = null;
  if (data.income?.ready && view.currencies.every((line) => line.income.unknown === 0)) {
    revenue = money(view.currencies.flatMap((line) => line.currency && line.income.amount !== null
      ? [{ currency: line.currency, amount: line.income.amount }] : []), data.reportingCurrency);
  }

  let costs: AdminMoneyMetric | null = null;
  const incompleteProvider = view.gaps.some((gap) => gap === "provider_missing" || gap === "provider_partial" || gap === "provider_unknown_ops");
  if (data.expenses?.ready && !incompleteProvider
    && view.currencies.every((line) => line.expenses.unknown === 0 && line.fees.unknown === 0)) {
    const amounts = view.currencies.flatMap((line) => {
      if (!line.currency) return [];
      // Fees + entered costs + provider consumption. Payments and top-ups are deliberately absent;
      // provider statements replace that month's provider figures, and estimates are not actual costs.
      const amount = addAmounts(addAmounts(addAmounts(addAmounts(null, line.fees.amount), line.expenses.amount), line.providerConfirmed), line.providerReported);
      return amount === null ? [] : [{ currency: line.currency, amount }];
    });
    costs = money(amounts, data.reportingCurrency);
  }
  return { revenue, costs };
}

export async function readAdminOverview(userId: string): Promise<AdminOverviewData> {
  const [orders, users, credits, financial] = await Promise.all([
    orderTotals(userId).catch((): OrderPair => ({ active: null, completed: null, entries: [] })),
    registeredUsers().catch(() => null),
    creditsSold().catch(() => null),
    financialTotals(userId).catch(() => ({ revenue: null, costs: null })),
  ]);
  return {
    activeOrders: orders.active,
    completedOrders: orders.completed,
    historicalMissingAccountOrders: users !== null && orders.completed !== null ? orders.entries.filter(entry => !users.has(entry.ownerId)).length : null,
    registeredUsers: users?.size ?? null,
    creditsSold: credits,
    revenue: financial.revenue,
    costs: financial.costs,
  };
}
