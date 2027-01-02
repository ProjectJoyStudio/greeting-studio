// Server-only Create Card order completion. One order delivers exactly one
// variant; the original completion time and exact final file remain immutable.
import { getAdmin, readCardRetentionHours } from "@/lib/admin/deleted-cards.server";
import { applyOrderDeadline } from "@/lib/admin/card-retention.server";

export async function completeCardOrder(input: {
  cardId: string;
  userId: string;
  sessionKey?: string;
  channel: string;
  mediaType?: "image/png" | "video/mp4";
  mp4JobId?: string;
}) {
  const db = await getAdmin();
  const { data: card, error } = await db
    .from("user_greeting_cards")
    .select("id, user_id, generation_package_id, attempt_session_key, delivered_at, deleted_at, permanently_deleted_at, final_storage_bucket, final_storage_path, delivered_final_storage_bucket, delivered_final_storage_path")
    .eq("id", input.cardId)
    .eq("user_id", input.userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!card || card.deleted_at || card.permanently_deleted_at) throw new Error("card_not_found");

  const sessionKey = card.attempt_session_key || input.sessionKey || "";
  const { data: session, error: sessionError } = sessionKey
    ? await db.from("user_card_attempt_sessions").select("id, card_id, closed_at, completed_at, delivered_card_id, delivery_channel, retention_started_at, purge_after").eq("user_id", input.userId).eq("session_key", sessionKey).maybeSingle()
    : { data: null, error: null };
  if (sessionError) throw new Error(sessionError.message);

  const recordedDelivery = card.delivered_at !== null;
  if (session?.closed_at && session.delivered_card_id && session.delivered_card_id !== card.id) {
    throw new Error("order_already_completed");
  }
  if (session?.closed_at && !session.delivered_card_id && !recordedDelivery) {
    throw new Error("delivered_variant_unknown");
  }

  const now = new Date().toISOString();
  const completedAt = session?.completed_at ?? card.delivered_at ?? now;
  const finalBucket = card.delivered_final_storage_bucket ?? card.final_storage_bucket ?? null;
  const finalPath = card.delivered_final_storage_path ?? card.final_storage_path ?? null;
  const completedHours = await readCardRetentionHours("completed");
  const deletedHours = await readCardRetentionHours("deleted");
  const orderPurgeAfter = new Date(Date.parse(completedAt) + completedHours * 3_600_000).toISOString();

  if (session) {
    const done = await db.rpc("complete_create_card_delivery", { _user_id: input.userId, _order_id: session.id, _card_id: card.id, _channel: input.channel, _format: input.mediaType ?? "image/png", _job_id: input.mp4JobId as string, _hours: completedHours });
    if (done.error || !done.data) throw new Error(done.error?.message ?? "card_delivery_failed");
    const original = done.data;
    if (!card.generation_package_id) await applyOrderDeadline(db, { userId: input.userId, sessionKey, completedAt: original, orderPurgeAfter: session.purge_after ?? new Date(Date.parse(original) + completedHours * 3_600_000).toISOString(), completedHours, deletedHours });
    const { markLoggedCardCompleted } = await import("./generation-log.server");
    await markLoggedCardCompleted(card.id, original);
    return { ok: true as const, completedAt: original, deliveredCardId: card.id, finalStored: input.mediaType === "video/mp4" || Boolean(finalPath) };
  }


  const cardPatch: {
    delivered_at?: string;
    status?: string;
    delivered_final_storage_bucket?: string | null;
    delivered_final_storage_path?: string | null;
  } = {};
  if (!card.delivered_at) {
    cardPatch.delivered_at = completedAt;
    cardPatch.status = "delivered";
    cardPatch.delivered_final_storage_bucket = finalBucket;
    cardPatch.delivered_final_storage_path = finalPath;
  }
  if (Object.keys(cardPatch).length) {
    const { error: updateError } = await db.from("user_greeting_cards").update(cardPatch).eq("id", card.id).eq("user_id", input.userId).is("delivered_at", null);
    if (updateError) throw new Error(updateError.message);
  }

  if (sessionKey) {
    await applyOrderDeadline(db, {
      userId: input.userId,
      sessionKey,
      completedAt,
      orderPurgeAfter,
      completedHours,
      deletedHours,
    });
  }

  if (!recordedDelivery) {
    const { error: eventError } = await db.from("user_card_events").insert({ card_id: card.id, owner_user_id: input.userId, event_type: "delivered", channel: input.channel });
    if (eventError) throw new Error(eventError.message);
    const { markLoggedCardCompleted } = await import("./generation-log.server");
    await markLoggedCardCompleted(card.id, completedAt);
  }
  return { ok: true as const, completedAt, deliveredCardId: card.id, finalStored: Boolean(finalPath) };
}
