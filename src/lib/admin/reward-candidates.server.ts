// Read-only projection of existing product registers and the credit ledger, plus the manual reward
// (Order 42): credits move only inside the database function admin_award_reward_credits.
import type { CustomerProducts } from "./customers";
import { REWARD_PAGE_SIZE, type RewardAwardResult, type RewardCandidate, type RewardCandidatesData, type RewardHistoryData, type RewardView } from "./reward-candidates";
// Existing admin clients use this boundary for tables not covered by their generated types.
type Row = Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOP = 100; // Size of the activity ranking, never an eligibility threshold; "All customers" lists every account.

export async function scan(db: Db, table: string, columns: string, userId: string | null, visit: (r: Row) => void, filter?: (q: Db) => Db) {
  // Stream one page at a time. Advance by received rows: the service may cap a page below 1,000.
  for (let offset = 0; ; ) {
    let q = db.from(table).select(columns).order("id");
    if (userId) q = q.eq("user_id", userId);
    if (filter) q = filter(q);
    const { data, error } = await q.range(offset, offset + 499);
    if (error || !Array.isArray(data)) throw new Error("unavailable");
    if (!data.length) return;
    for (const row of data) visit(row);
    offset += data.length;
  }
}
async function count(q: Db): Promise<number> {
  const { count, error } = await q;
  if (error || typeof count !== "number") throw new Error("unavailable");
  return count;
}
const numeric = (v: unknown): number => {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Error("unavailable");
  return v;
};

type Activity = Omit<RewardCandidate, "name" | "email" | "status">;
async function candidate(db: Db, userId: string): Promise<Activity> {
  const { products, ...figures } = await measureCustomer(db, userId);
  void products;
  return figures;
}
/**
 * One customer's recorded figures. `products` splits the same completed-order count by product and adds
 * how many records were started there (Customers page, Order 44); null when any product could not be read.
 */
export async function measureCustomer(db: Db, userId: string): Promise<Activity & { products: CustomerProducts | null }> {
  const products: CustomerProducts = {
    cards: { started: 0, completed: 0 }, live: { started: 0, completed: 0 }, video: { started: 0, completed: 0 },
    books: { started: 0, completed: 0 }, other: { started: 0, completed: 0 },
  };
  let productsReliable = true;
  const days = new Set<string>();
  let last: string | null = null;
  let activityReliable = true;
  const activity = (...values: unknown[]) => {
    for (const value of values) {
      if (value === null || value === undefined) continue;
      if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) throw new Error("unavailable");
      const iso = new Date(value).toISOString();
      days.add(iso.slice(0, 10));
      if (last === null || iso > last) last = iso;
    }
  };
  let completedOrders: number | null = 0;
  try {
    // A session and its variants count once, preserving delivery evidence after deletion.
    const deliveredKeys = new Set<string>();
    await scan(db, "user_greeting_cards", "id,attempt_session_key,created_at,delivered_at,retention_started_at", userId, r => {
      activity(r["created_at"], r["delivered_at"]);
      if (typeof r["attempt_session_key"] !== "string") products.cards.started += 1;
      if (r["delivered_at"] || r["retention_started_at"]) {
        if (typeof r["attempt_session_key"] === "string") deliveredKeys.add(r["attempt_session_key"]);
        else { completedOrders! += 1; products.cards.completed += 1; }
      }
    });
    const linked = new Set<string>();
    await scan(db, "user_card_attempt_sessions", "id,session_key,free_order_id,created_at,completed_at,delivered_card_id", userId, r => {
      // A session that was only closed (abandoned, expired) is neither a completed order nor customer activity.
      activity(r["created_at"], r["completed_at"]);
      if (typeof r["free_order_id"] === "string") linked.add(r["free_order_id"]);
      products.cards.started += 1;
      if (r["completed_at"] || r["delivered_card_id"] || deliveredKeys.has(String(r["session_key"]))) { completedOrders! += 1; products.cards.completed += 1; }
    });
    await scan(db, "orders", "id,status,created_at,completed_at", userId, r => {
      activity(r["created_at"], r["completed_at"]);
      if (linked.has(String(r["id"]))) return;
      products.other.started += 1;
      if (r["status"] === "completed") { completedOrders! += 1; products.other.completed += 1; }
    });
    // Existing SQL-backed Live Cards order classifier handles sessions and standalone legacy images.
    const { searchLiveOrders } = await import("./live-orders/orders.server");
    let seen = 0;
    let expected: number | null = null;
    for (let page = 0; ; page++) {
      const result = await searchLiveOrders({ field: "user", value: userId, stage: null, page });
      if (expected === null) expected = result.total;
      if (result.total !== expected) throw new Error("unavailable");
      for (const r of result.rows) {
        activity(r.createdAt, r.firstDeliveredAt);
        if (r.stage === "completed" || r.stage === "delivered" || r.firstDeliveredAt !== null || r.finalized > 0) { completedOrders! += 1; products.live.completed += 1; }
      }
      seen += result.rows.length;
      if (seen >= expected) break;
      if (!result.rows.length) throw new Error("unavailable");
    }
    products.live.started = expected ?? 0;
    products.video.completed = await count(db.from("pvg_projects").select("id", { count: "exact", head: true }).eq("user_id", userId)
      .or("status.eq.completed,and(status_before_delete.eq.completed,deleted_at.not.is.null),and(status_before_delete.eq.completed,permanently_deleted.is.true)"));
    products.books.completed = await count(db.from("memory_book_projects").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("status", "completed"));
    completedOrders += products.video.completed + products.books.completed;
    products.video.started = await count(db.from("pvg_projects").select("id", { count: "exact", head: true }).eq("user_id", userId));
    products.books.started = await count(db.from("memory_book_projects").select("id", { count: "exact", head: true }).eq("user_id", userId));
  } catch { completedOrders = null; activityReliable = false; productsReliable = false; }

  // Product creations, saved drafts and recorded completion/handoff events, not background updated_at.
  for (const [table, columns] of [
    ["pvg_projects", "id,created_at,delivered_at,first_download_at"],
    ["memory_book_projects", "id,created_at,completed_at"],
    ["user_card_drafts", "id,created_at"],
    ["greeting_calendar_events", "id,created_at,acknowledged_at"],
  ]) {
    try { await scan(db, table, columns, userId, r => { for (const [key, value] of Object.entries(r)) if (key !== "id") activity(value); }); }
    catch { activityReliable = false; }
  }
  let paidCredits: number | null = 0;
  let purchaseBonus: number | null = 0;
  try {
    await scan(db, "credit_purchase_orders", "id,credits,bonus_credits_granted,confirmed_at", userId, r => {
      paidCredits! += numeric(r["credits"]);
      purchaseBonus! += numeric(r["bonus_credits_granted"]);
      activity(r["confirmed_at"]);
    }, q => q.eq("status", "paid").not("confirmed_at", "is", null));
  } catch { paidCredits = null; purchaseBonus = null; activityReliable = false; }
  let giftCredits: number | null = 0;
  let promotionalCredits: number | null = 0;
  let adjustments: number | null = 0;
  let spentCredits: number | null = 0;
  try {
    await scan(db, "credit_transactions", "id,txn_type,amount,created_at", userId, r => {
      const amount = numeric(r["amount"]);
      // Admin grants, promotions and automatic refunds do not prove a customer's active day.
      if (["order_charge", "storage_extension", "charity_donation", "gift_redemption"].includes(String(r["txn_type"]))) activity(r["created_at"]);
      if (r["txn_type"] === "gift_redemption" && amount > 0) giftCredits! += amount;
      if (r["txn_type"] === "promotional_bonus" && amount > 0) promotionalCredits! += amount;
      // Adjustments are not proof of a paid purchase or a gift: show them separately, signed.
      if (r["txn_type"] === "manual_adjustment") adjustments! += amount;
      if (amount < 0 && ["order_charge", "storage_extension", "charity_donation"].includes(String(r["txn_type"]))) spentCredits! += -amount;
    }, q => q.eq("status", "completed"));
  } catch { giftCredits = promotionalCredits = adjustments = spentCredits = null; activityReliable = false; }
  return { userId, products: productsReliable ? products : null, completedOrders, activeDays: activityReliable ? days.size : null,
    lastActivity: activityReliable ? last : null, paidCredits, purchaseBonus, giftCredits, promotionalCredits, adjustments, spentCredits };
}
const rank = (a: Activity, b: Activity) =>
  (b.activeDays ?? -1) - (a.activeDays ?? -1) || (b.completedOrders ?? -1) - (a.completedOrders ?? -1)
  || (b.lastActivity ?? "").localeCompare(a.lastActivity ?? "") || a.userId.localeCompare(b.userId);

interface Profile { id: string; display_name: string | null; account_status: string; created_at: string }
const PROFILE = "id,display_name,account_status,created_at";
const newestFirst = (a: Profile, b: Profile) => b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id);

/** Staff accounts (any role other than customer) never appear on this page. */
export async function staffIds(db: Db): Promise<Set<string>> {
  const staff = new Set<string>();
  await scan(db, "user_roles", "id,user_id,role", null, r => { staff.add(String(r["user_id"])); }, q => q.neq("role", "customer"));
  return staff;
}
/** Account IDs whose profile name or registered e-mail contains the text, or the account with that User ID. */
async function matchingIds(db: Db, search: string): Promise<Set<string>> {
  const ids = new Set<string>();
  if (UUID.test(search)) { ids.add(search.toLowerCase()); return ids; }
  const needle = search.toLowerCase();
  const pattern = `%${search.replace(/[\\%_]/g, c => `\\${c}`)}%`;
  await scan(db, "profiles", "id", null, r => { ids.add(String(r["id"])); }, q => q.ilike("display_name", pattern));
  // E-mail addresses live only in the sign-in records; they are read there and never copied.
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error || !data || !Array.isArray(data.users)) throw new Error("unavailable");
    for (const u of data.users) if (typeof u.email === "string" && u.email.toLowerCase().includes(needle)) ids.add(u.id);
    if (data.users.length === 0 || !data.nextPage) break;
  }
  return ids;
}
async function profilesByIds(db: Db, ids: string[]): Promise<Profile[]> {
  const found: Profile[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await db.from("profiles").select(PROFILE).in("id", ids.slice(i, i + 100));
    if (error || !Array.isArray(data)) throw new Error("unavailable");
    found.push(...(data as Profile[]));
  }
  return found;
}
async function emailOf(db: Db, userId: string): Promise<string | null> {
  try {
    const { data, error } = await db.auth.admin.getUserById(userId);
    if (error || !data?.user) return null;
    return typeof data.user.email === "string" ? data.user.email : "";
  } catch { return null; }
}
async function describe(db: Db, profile: Profile, activity?: Activity): Promise<RewardCandidate> {
  const [figures, email] = await Promise.all([activity ?? candidate(db, profile.id), emailOf(db, profile.id)]);
  return { ...figures, name: (profile.display_name ?? "").trim(), email, status: String(profile.account_status) };
}
export async function inBatches<T, R>(items: T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += 5) out.push(...await Promise.all(items.slice(i, i + 5).map(run)));
  return out;
}

export async function readRewardCandidates(search: string, view: RewardView, page: number): Promise<RewardCandidatesData> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db: Db = supabaseAdmin;
  try {
    const staff = await staffIds(db);
    // With a search, the matching accounts are resolved first; without one, every profile is read in pages.
    const matched = search ? (await profilesByIds(db, [...await matchingIds(db, search)])).filter(p => !staff.has(p.id)).sort(newestFirst) : null;

    if (view === "all") {
      let total: number;
      let shown: Profile[];
      if (matched) {
        total = matched.length;
        shown = matched.slice((page - 1) * REWARD_PAGE_SIZE, page * REWARD_PAGE_SIZE);
      } else {
        // Every registered customer account, whatever its status or activity; newest registrations first.
        let q = db.from("profiles").select(PROFILE, { count: "exact" }).order("created_at", { ascending: false }).order("id");
        if (staff.size) q = q.not("id", "in", `(${[...staff].join(",")})`);
        const { data, error, count: exact } = await q.range((page - 1) * REWARD_PAGE_SIZE, page * REWARD_PAGE_SIZE - 1);
        if (error || !Array.isArray(data) || typeof exact !== "number") throw new Error("unavailable");
        total = exact;
        shown = data as Profile[];
      }
      return { allowed: true, unavailable: false, total, page, rows: await inBatches(shown, p => describe(db, p)) };
    }

    // Activity ranking: every customer account is measured; only the leaders are kept for display.
    let total = 0;
    const leaders: { profile: Profile; figures: Activity }[] = [];
    const order = (a: { figures: Activity }, b: { figures: Activity }) => rank(a.figures, b.figures);
    const consider = async (profile: Profile) => {
      if (staff.has(profile.id)) return;
      total++;
      leaders.push({ profile, figures: await candidate(db, profile.id) });
      leaders.sort(order);
      if (leaders.length > TOP) leaders.pop();
    };
    if (matched) for (const profile of matched) await consider(profile);
    else for (let offset = 0; ; ) {
      const { data, error } = await db.from("profiles").select(PROFILE).order("id").range(offset, offset + 49);
      if (error || !Array.isArray(data)) throw new Error("unavailable");
      if (!data.length) break;
      for (const profile of data as Profile[]) await consider(profile);
      offset += data.length;
    }
    return { allowed: true, unavailable: false, total, page: 1, rows: await inBatches(leaders, l => describe(db, l.profile, l.figures)) };
  } catch { return { allowed: true, unavailable: true, rows: [], total: 0, page: 1 }; }
}

const HISTORY = 100;
/** Latest manual rewards from the existing credit history (source "admin_reward"), newest first. */
export async function readRewardHistory(search: string): Promise<RewardHistoryData> {
  if (search && !UUID.test(search)) return { allowed: true, unavailable: false, rows: [] };
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db: Db = supabaseAdmin;
  let q = db.from("credit_transactions").select("id,user_id,amount,description,metadata,reference_id,created_at")
    .eq("source", "admin_reward").order("created_at", { ascending: false }).order("id");
  if (search) q = q.eq("user_id", search.toLowerCase());
  const { data, error } = await q.range(0, HISTORY - 1);
  if (error || !Array.isArray(data)) return { allowed: true, unavailable: true, rows: [] };
  const text = (v: unknown) => typeof v === "string" && v ? v : null;
  return { allowed: true, unavailable: false, rows: (data as Row[]).map(r => {
    const meta = r["metadata"] && typeof r["metadata"] === "object" ? r["metadata"] as Row : {};
    return { id: String(r["id"]), operationId: text(r["reference_id"]), userId: String(r["user_id"]),
      amount: typeof r["amount"] === "number" ? r["amount"] : 0, reason: text(r["description"]),
      adminId: text(meta["admin_id"]), createdAt: String(r["created_at"]) };
  }) };
}

/**
 * One confirmed reward. `actor` is the signed-in Super Admin taken from the server session, never from
 * the browser. Eligibility, the balance change, the history record and the audit entry happen together
 * in the database; a repeated operation ID adds nothing.
 */
export async function awardRewardCredits(actor: string, input: { userId: string; amount: number; reason: string; operationId: string }): Promise<RewardAwardResult> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db: Db = supabaseAdmin;
  const { data, error } = await db.rpc("admin_award_reward_credits", {
    _actor: actor, _user_id: input.userId, _amount: input.amount, _reason: input.reason, _operation_id: input.operationId,
  });
  if (error || !data || typeof data !== "object") return { ok: false, error: "failed" };
  const result = data as Row;
  if (result["ok"] === true) return { ok: true, reused: result["reused"] === true };
  const code = String(result["error"]);
  if (code === "forbidden" || code === "not_eligible" || code === "operation_mismatch") return { ok: false, error: code };
  if (code === "invalid_amount" || code === "reason_required") return { ok: false, error: "invalid" };
  return { ok: false, error: "failed" };
}
