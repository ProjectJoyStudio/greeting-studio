// One-time customer notice about a manual reward (Order 43). The source is the existing credit
// history (source "admin_reward"); a notice is acknowledged by one existing in-site notification
// record per reward (unique dedupe key, read time). Nothing here touches credits or balances.
import type { RewardNotice } from "./reward-notice";
type Row = Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
const key = (transactionId: string) => `reward_notice:${transactionId}`;
const SHOWN = 10; // Notices handed to one visit; the rest follow on the next visit.

export async function pendingRewardNotices(userId: string): Promise<RewardNotice[]> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db: Db = supabaseAdmin;
  const pending: RewardNotice[] = [];
  // Oldest first, page by page, so an old acknowledged reward never hides a newer unseen one.
  for (let offset = 0; pending.length < SHOWN; ) {
    const { data, error } = await db.from("credit_transactions").select("id,amount,description")
      .eq("user_id", userId).eq("source", "admin_reward").eq("status", "completed")
      .order("created_at").order("id").range(offset, offset + 49);
    if (error || !Array.isArray(data)) throw new Error("reward_notices_unavailable");
    if (!data.length) break;
    const rows = data as Row[];
    const { data: seen, error: seenError } = await db.from("notification_jobs").select("dedupe_key")
      .eq("user_id", userId).in("dedupe_key", rows.map(r => key(String(r["id"])))).not("read_at", "is", null);
    if (seenError || !Array.isArray(seen)) throw new Error("reward_notices_unavailable");
    const closed = new Set((seen as Row[]).map(r => String(r["dedupe_key"])));
    for (const r of rows) {
      const id = String(r["id"]);
      if (closed.has(key(id)) || typeof r["amount"] !== "number" || r["amount"] <= 0) continue;
      pending.push({ id, amount: r["amount"], reason: typeof r["description"] === "string" && r["description"] ? r["description"] : null });
      if (pending.length >= SHOWN) break;
    }
    offset += rows.length;
  }
  return pending;
}

/** Records that the customer closed the notice of their own reward. Repeating it changes nothing. */
export async function acknowledgeRewardNotice(userId: string, transactionId: string): Promise<boolean> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db: Db = supabaseAdmin;
  const { data: reward, error } = await db.from("credit_transactions").select("id,amount")
    .eq("id", transactionId).eq("user_id", userId).eq("source", "admin_reward").maybeSingle();
  if (error || !reward) return false;
  const now = new Date().toISOString();
  // Status "sent": the Memory Book notices list reads only "delivered" in-site records.
  const { error: insertError } = await db.from("notification_jobs").insert({
    user_id: userId, notification_type: "reward.credits", channel: "in_app", status: "sent",
    sent_at: now, read_at: now, dedupe_key: key(transactionId),
    payload: { transaction_id: transactionId, amount: (reward as Row)["amount"] },
  });
  if (!insertError) return true;
  if ((insertError as { code?: string }).code !== "23505") return false;
  const { error: updateError } = await db.from("notification_jobs").update({ read_at: now })
    .eq("user_id", userId).eq("dedupe_key", key(transactionId)).is("read_at", null);
  return !updateError;
}
