// One-time customer notice about a manual reward (Order 43). The source is the existing credit
// history (source "admin_reward"); a notice is acknowledged by one existing in-site notification
// record per reward (unique dedupe key, read time). Nothing here touches credits or balances.
import { needsTranslation, protectText, restoreText } from "@/lib/support/translation-model";
import type { RewardLang, RewardNotice } from "./reward-notice";
type Row = Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
const key = (transactionId: string) => `reward_notice:${transactionId}`;
// Order 43.1: one saved translation of a reward reason per language, in the same register.
const reasonKey = (transactionId: string, lang: RewardLang) => `reward_reason:${transactionId}:${lang}`;
const REASON_TYPE = "reward.reason_translation";
/** An unfinished translation older than this was abandoned and may be started again. */
const CLAIM_MS = 2 * 60_000;
const SHOWN = 10; // Notices handed to one visit; the rest follow on the next visit.

export async function pendingRewardNotices(userId: string, lang: RewardLang): Promise<RewardNotice[]> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db: Db = supabaseAdmin;
  const pending: RewardNotice[] = [];
  const authors = new Map<string, string>();
  // Oldest first, page by page, so an old acknowledged reward never hides a newer unseen one.
  for (let offset = 0; pending.length < SHOWN; ) {
    const { data, error } = await db.from("credit_transactions").select("id,amount,description,metadata")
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
      const reason = typeof r["description"] === "string" && r["description"] ? r["description"] : null;
      pending.push({ id, amount: r["amount"], reason, translated: null, translate: false });
      authors.set(id, adminOf(r));
      if (pending.length >= SHOWN) break;
    }
    offset += rows.length;
  }
  // Translations never hold a notice back: any failure below leaves the original reason.
  try {
    const withReason = pending.filter(n => n.reason);
    if (withReason.length) {
      const { data: saved } = await db.from("notification_jobs").select("dedupe_key,payload")
        .eq("user_id", userId).in("dedupe_key", withReason.map(n => reasonKey(n.id, lang)));
      const texts = new Map<string, Row>();
      for (const row of (Array.isArray(saved) ? saved : []) as Row[]) texts.set(String(row["dedupe_key"]), (row["payload"] ?? {}) as Row);
      const declared = await languagesOfAdmins(db, [...authors.values()]);
      for (const n of withReason) {
        const payload = texts.get(reasonKey(n.id, lang));
        const text = payload && payload["source"] === n.reason && typeof payload["text"] === "string" ? payload["text"] : null;
        if (text) n.translated = text;
        else n.translate = needsTranslation(n.reason ?? "", declared.get(authors.get(n.id) ?? "") ?? null, lang);
      }
    }
  } catch (err) {
    console.error("Reward notice: saved translations could not be read; originals are shown.", err);
  }
  return pending;
}

const adminOf = (row: Row): string => {
  const meta = row["metadata"];
  const id = meta && typeof meta === "object" ? (meta as Row)["admin_id"] : null;
  return typeof id === "string" ? id : "";
};

/** The account language of the Super Admins who wrote these reasons: a reason already in the reader's language is not sent. */
async function languagesOfAdmins(db: Db, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const wanted = [...new Set(ids.filter(Boolean))];
  if (!wanted.length) return out;
  const { data } = await db.from("profiles").select("id,preferred_language").in("id", wanted);
  for (const row of (Array.isArray(data) ? data : []) as Row[]) {
    if (typeof row["preferred_language"] === "string") out.set(String(row["id"]), row["preferred_language"]);
  }
  return out;
}

/**
 * The reason of the customer's own reward in their language. Translated once per reward and
 * language with the existing DeepL integration and saved; later requests reuse the saved text.
 * Returns null on any failure, and the original reason stays on screen. Only reads the reward.
 */
export async function translateRewardReason(userId: string, transactionId: string, lang: RewardLang): Promise<string | null> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db: Db = supabaseAdmin;
    const { data: reward, error } = await db.from("credit_transactions").select("id,description,metadata")
      .eq("id", transactionId).eq("user_id", userId).eq("source", "admin_reward").eq("status", "completed").maybeSingle();
    const reason = !error && reward && typeof (reward as Row)["description"] === "string" ? String((reward as Row)["description"]) : "";
    if (!reason) return null;
    const dedupe = reasonKey(transactionId, lang);
    const saved = async (): Promise<Row | null> => {
      const { data } = await db.from("notification_jobs").select("id,payload,created_at").eq("user_id", userId).eq("dedupe_key", dedupe).maybeSingle();
      return (data as Row | null) ?? null;
    };
    const textOf = (row: Row | null): string | null => {
      const payload = (row?.["payload"] ?? {}) as Row;
      return payload["source"] === reason && typeof payload["text"] === "string" && payload["text"] ? payload["text"] : null;
    };
    const before = await saved();
    const known = textOf(before);
    if (known) return known;
    if (before) {
      // Another request is translating it now; an abandoned one is cleared for the next visit.
      if (Date.now() - Date.parse(String(before["created_at"])) > CLAIM_MS) {
        await db.from("notification_jobs").delete().eq("id", before["id"]).eq("notification_type", REASON_TYPE);
      }
      return null;
    }
    const declared = (await languagesOfAdmins(db, [adminOf(reward as Row)])).get(adminOf(reward as Row)) ?? null;
    if (!needsTranslation(reason, declared, lang)) return null;
    // The unique key lets exactly one request ask the translation service.
    const now = new Date().toISOString();
    const base = { transaction_id: transactionId, lang, source: reason };
    const { data: claim, error: claimError } = await db.from("notification_jobs").insert({
      user_id: userId, notification_type: REASON_TYPE, channel: "in_app", status: "sent",
      sent_at: now, read_at: now, dedupe_key: dedupe, payload: base,
    }).select("id").single();
    if (claimError || !claim) return null;
    const claimId = (claim as Row)["id"];
    try {
      const { deeplTranslateDetect } = await import("@/lib/translation/deepl.server");
      const { DEEPL_TARGET } = await import("@/lib/translation/types");
      const { xml, tokens } = protectText(reason);
      const [answer] = await deeplTranslateDetect([xml], DEEPL_TARGET[lang], "other");
      const text = answer ? restoreText(answer.text, tokens)?.trim() : null;
      if (!text) throw new Error("reward_reason_translation_unusable");
      const { error: saveError } = await db.from("notification_jobs")
        .update({ payload: { ...base, text, detected: answer?.detected ?? null } }).eq("id", claimId);
      if (saveError) throw new Error("reward_reason_translation_not_saved");
      return text;
    } catch (err) {
      // Nothing usable was saved: release the key so a later visit can try again.
      await db.from("notification_jobs").delete().eq("id", claimId);
      console.error("Reward notice: the reason could not be translated; the original is shown.", err instanceof Error ? err.message : err);
      return null;
    }
  } catch {
    return null;
  }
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
