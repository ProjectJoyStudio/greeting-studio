// Server-only Create Card order completion. One order delivers exactly one
// variant; the original completion time and exact final file remain immutable.
import { getAdmin, readCardRetentionHours } from "@/lib/admin/deleted-cards.server";
import { applyOrderDeadline } from "@/lib/admin/card-retention.server";

export async function completeCardOrder(input: {
  cardId: string;
  userId: string;
  sessionKey?: string;
  channel: string;
}) {
  const db = await getAdmin();
  const { data: card, error } = await db
    .from("user_greeting_cards")
    .select("id, user_id, attempt_session_key, delivered_at, deleted_at, permanently_deleted_at, final_storage_bucket, final_storage_path, delivered_final_storage_bucket, delivered_final_storage_path")
    .eq("id", input.cardId)
    .eq("user_id", input.userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!card || card.deleted_at || card.permanently_deleted_at) throw new Error("card_not_found");

  const sessionKey = input.sessionKey || card.attempt_session_key || "";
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
    let write;
    if (!session.closed_at) {
      write = await db
        .from("user_card_attempt_sessions")
        .update({
          card_id: card.id,
          closed_at: completedAt,
          completed_at: completedAt,
          delivered_card_id: card.id,
          delivery_channel: input.channel,
          retention_started_at: completedAt,
          purge_after: orderPurgeAfter,
          updated_at: now,
        })
        .eq("id", session.id)
        .is("closed_at", null)
        .select("id");
    } else {
      // Idempotent retry of the same delivery can repair an interrupted write,
      // but can never replace the recorded delivered variant or timestamp.
      write = await db
        .from("user_card_attempt_sessions")
        .update({
          completed_at: session.completed_at ?? completedAt,
          delivered_card_id: session.delivered_card_id ?? card.id,
          delivery_channel: session.delivery_channel ?? input.channel,
          retention_started_at: session.retention_started_at ?? completedAt,
          purge_after: session.purge_after ?? orderPurgeAfter,
          updated_at: now,
        })
        .eq("id", session.id)
        .select("id");
    }
    if (write.error) throw new Error(write.error.message);
    if (!session.closed_at && !write.data?.length) throw new Error("order_already_completed");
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
