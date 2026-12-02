// Server-only helpers for the "Deleted User Postcards" recycle bin.

export const USER_CARD_BUCKET = "user-greeting-cards";
export const RETENTION_KEY = "deleted_cards_retention_days";
export const DEFAULT_RETENTION_DAYS = 30;

type Admin = Awaited<typeof import("@/integrations/supabase/client.server")>["supabaseAdmin"];

export async function getAdmin(): Promise<Admin> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as Admin;
}

export async function readRetentionDays(): Promise<number> {
  const supabaseAdmin = await getAdmin();
  const { data } = await supabaseAdmin
    .from("app_settings")
    .select("value")
    .eq("key", RETENTION_KEY)
    .maybeSingle();
  const raw = (data?.value ?? {}) as { days?: unknown };
  const days = Number(raw.days);
  return Number.isFinite(days) && days > 0 ? Math.min(Math.round(days), 3650) : DEFAULT_RETENTION_DAYS;
}



/** Writes one administrator action into the activity log. */
export async function recordAdminAction(input: {
  actorUserId: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  affectedUserId?: string | null;
  previous?: unknown;
  next?: unknown;
}): Promise<void> {
  const supabaseAdmin = await getAdmin();
  await supabaseAdmin.from("admin_audit_log").insert({
    actor_user_id: input.actorUserId,
    action: input.action,
    entity_type: input.entityType,
    entity_id: input.entityId ?? null,
    previous_data: (input.previous ?? null) as never,
    new_data: (input.next ?? null) as never,
    request_metadata: { affected_user_id: input.affectedUserId ?? null },
  });
}
// ---------------------------------------------------------------------------
// Live Greeting Cards — deleted source images share the same recycle-bin rules
// as user postcards: soft delete, retention window, permanent purge.
// ---------------------------------------------------------------------------





/** Create Card's own keep period (download and deletion); Live Cards keeps RETENTION_KEY. */
export async function readCardRetentionDays(): Promise<number> {
  const { CARD_RETENTION_KEY, DEFAULT_CARD_RETENTION_DAYS } = await import("@/lib/greeting-card/retention");
  const supabaseAdmin = await getAdmin();
  const { data, error } = await supabaseAdmin.from("app_settings").select("value").eq("key", CARD_RETENTION_KEY).maybeSingle();
  if (error) throw new Error(error.message);
  const days = Number((data?.value as { days?: unknown } | null)?.days);
  return Number.isFinite(days) && days > 0 ? Math.min(Math.round(days), 3650) : DEFAULT_CARD_RETENTION_DAYS;
}

/**
 * Admin and Super Admin always; an Editor only with the explicit
 * card_recovery permission (never every Editor).
 */
export async function assertCanRecoverCards(userId: string): Promise<void> {
  const supabaseAdmin = await getAdmin();
  const { data, error } = await supabaseAdmin.rpc("can_recover_cards" as never, { _user_id: userId } as never);
  if (error || data !== true) throw new Error("forbidden");
}

/**
 * Returns a deleted or downloaded card to its owner while its deadline lasts.
 * The countdown is kept, never restarted; every recovery is logged.
 */
export async function recoverCardForOwner(cardId: string, actorUserId: string, reason: string | null) {
  const { recoveryDecision } = await import("@/lib/greeting-card/retention");
  const supabaseAdmin = await getAdmin();
  const { data: card, error } = await supabaseAdmin
    .from("user_greeting_cards")
    .select("id, user_id, deleted_at, delivered_at, purge_after, retention_started_at, recovered_at")
    .eq("id", cardId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!card) throw new Error("card_not_found");
  // Physical presence is checked by the caller; the deadline is never moved,
  // so an expired or undated card is returned as-is (no countdown restart).
  const decision = recoveryDecision(card, new Date());
  const now = new Date().toISOString();
  const next = {
    deleted_at: null,
    deleted_by: null,
    recovered_at: now,
    recovered_by: actorUserId,
    retention_started_at: card.retention_started_at ?? card.deleted_at ?? card.delivered_at,
    purge_after: card.purge_after,
  };
  let cas = supabaseAdmin.from("user_greeting_cards").update(next).eq("id", card.id);
  cas = card.purge_after ? cas.eq("purge_after", card.purge_after) : cas.is("purge_after", null);
  const { error: upd } = await cas;
  if (upd) throw new Error(upd.message);
  await recordAdminAction({
    actorUserId,
    action: "user_card.recovered",
    entityType: "user_greeting_card",
    entityId: card.id,
    affectedUserId: card.user_id,
    previous: { deleted_at: card.deleted_at, delivered_at: card.delivered_at, purge_after: card.purge_after, recovered_at: card.recovered_at },
    next: { ...next, reason, decision },
  });
  return { ok: true as const, purgeAfter: card.purge_after };
}

/** Global Create Card keep period in hours ("completed" = downloaded/shared, "deleted" = trash). */
export async function readCardRetentionHours(kind: "completed" | "deleted"): Promise<number> {
  const r = await import("@/lib/greeting-card/retention");
  const supabaseAdmin = await getAdmin();
  const key = kind === "completed" ? r.COMPLETED_RETENTION_KEY : r.DELETED_RETENTION_KEY;
  const { data, error } = await supabaseAdmin.from("app_settings").select("value").eq("key", key).maybeSingle();
  if (error) throw new Error(error.message);
  const hours = r.validRetentionHours((data?.value as { hours?: unknown } | null)?.hours);
  if (hours) return hours;
  return (await readCardRetentionDays()) * 24;
}
