// Read-only projection of existing product registers and the credit ledger, plus the manual reward
// (Order 42): credits move only inside the database function admin_award_reward_credits.
import type { RewardAwardResult, RewardCandidate, RewardCandidatesData, RewardHistoryData } from "./reward-candidates";
// Existing admin clients use this boundary for tables not covered by their generated types.
type Row = Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOP = 100; // Display size, never an eligibility threshold; every matching customer is considered.

async function scan(db: Db, table: string, columns: string, userId: string | null, visit: (r: Row) => void, filter?: (q: Db) => Db) {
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

async function candidate(db: Db, userId: string): Promise<RewardCandidate> {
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
      if (r["delivered_at"] || r["retention_started_at"]) {
        if (typeof r["attempt_session_key"] === "string") deliveredKeys.add(r["attempt_session_key"]);
        else completedOrders! += 1;
      }
    });
    const linked = new Set<string>();
    await scan(db, "user_card_attempt_sessions", "id,session_key,free_order_id,created_at,closed_at,completed_at,delivered_card_id", userId, r => {
      activity(r["created_at"], r["completed_at"], r["closed_at"]);
      if (typeof r["free_order_id"] === "string") linked.add(r["free_order_id"]);
      if (r["closed_at"] || r["completed_at"] || r["delivered_card_id"] || deliveredKeys.has(String(r["session_key"]))) completedOrders! += 1;
    });
    await scan(db, "orders", "id,status,created_at,completed_at", userId, r => {
      activity(r["created_at"], r["completed_at"]);
      if (!linked.has(String(r["id"])) && r["status"] === "completed") completedOrders! += 1;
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
        if (r.stage === "completed" || r.stage === "delivered" || r.firstDeliveredAt !== null || r.finalized > 0) completedOrders! += 1;
      }
      seen += result.rows.length;
      if (seen >= expected) break;
      if (!result.rows.length) throw new Error("unavailable");
    }
    completedOrders += await count(db.from("pvg_projects").select("id", { count: "exact", head: true }).eq("user_id", userId)
      .or("status.eq.completed,and(status_before_delete.eq.completed,deleted_at.not.is.null),and(status_before_delete.eq.completed,permanently_deleted.is.true)"));
    completedOrders += await count(db.from("memory_book_projects").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("status", "completed"));
  } catch { completedOrders = null; activityReliable = false; }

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
  return { userId, completedOrders, activeDays: activityReliable ? days.size : null,
    lastActivity: activityReliable ? last : null, paidCredits, purchaseBonus, giftCredits, promotionalCredits, adjustments, spentCredits };
}
const rank = (a: RewardCandidate, b: RewardCandidate) =>
  (b.activeDays ?? -1) - (a.activeDays ?? -1) || (b.completedOrders ?? -1) - (a.completedOrders ?? -1)
  || (b.lastActivity ?? "").localeCompare(a.lastActivity ?? "") || a.userId.localeCompare(b.userId);

export async function readRewardCandidates(search: string): Promise<RewardCandidatesData> {
  if (search && !UUID.test(search)) return { allowed: true, unavailable: false, rows: [], total: 0 };
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  let total = 0;
  const rows: RewardCandidate[] = [];
  try {
    // Profile pages are processed serially; keep only the displayed leaders, never all customer records.
    for (let offset = 0; ; ) {
      let q = db.from("profiles").select("id").eq("account_status", "active").order("id");
      if (search) q = q.eq("id", search.toLowerCase());
      const { data, error } = await q.range(offset, offset + 49);
      if (error || !data) throw new Error("unavailable");
      if (!data.length) break;
      const { data: roles, error: roleError } = await db.from("user_roles").select("user_id,role").in("user_id", data.map(r => r.id));
      if (roleError || !roles) throw new Error("unavailable");
      const staff = new Set(roles.filter(r => r.role !== "customer").map(r => r.user_id));
      for (const profile of data) {
        if (staff.has(profile.id)) continue;
        const row = await candidate(db, profile.id);
        // No eligibility cutoff: accounts with no activity remain at the bottom with verified zeros.
        total++;
        rows.push(row); rows.sort(rank);
        if (rows.length > TOP) rows.pop();
      }
      offset += data.length;
    }
    return { allowed: true, unavailable: false, rows, total };
  } catch { return { allowed: true, unavailable: true, rows: [], total: 0 }; }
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
