// Administration actions on single Live Greeting Card animations. The list and
// search live in ./live-orders; every action here needs its own live_* permission.

import { createServerFn } from "@tanstack/react-start";
import { parseManualInput as parseManualInputSync } from "@/lib/cleanup/manual-input";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** One recorded Live Cards file with its R2 primary / B2 backup placement state. */
export type AdminLiveStorageFile = {
  role: "source" | "animation" | "final" | "music";
  provider: string;
  object_key: string;
  r2_status: string | null;
  b2_status: string | null;
  size_bytes: number | null;
  checksum_match: boolean | null;
  b2_verified_at: string | null;
  b2_error: string | null;
};

/** Live Cards staff permission of the signed-in caller; the role alone gives none. */
async function assertLive(userId: string, permission: import("./live-orders/model").LivePermission) {
  await (await import("./live-orders/orders.server")).requireLive(userId, permission);
}

/**
 * Administration deletion follows exactly the greeting-card rules: the record
 * is kept for the retention period, can be restored, and is only removed for
 * good once that period has passed.
 */
export const adminDeleteLiveGreeting = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { animationId: string }) => {
    if (!input?.animationId) throw new Error("animationId is required");
    return { animationId: input.animationId };
  })
  .handler(async ({ data, context }) => {
    await assertLive(context.userId, "live_delete");
    const {changeAnimationTrash}=await import("@/lib/live-cards/retention.server");
    await changeAnimationTrash(data.animationId,context.userId,false);
    return {ok:true};
  });

/** Brings a deleted live greeting card back into the owner's account. */
export const adminRestoreLiveGreeting = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { animationId: string }) => {
    if (!input?.animationId) throw new Error("animationId is required");
    return { animationId: input.animationId };
  })
  .handler(async ({ data, context }) => {
    await assertLive(context.userId, "live_recover");
    const {changeAnimationTrash}=await import("@/lib/live-cards/retention.server");
    return changeAnimationTrash(data.animationId,context.userId,true);
  });

/** Irreversible removal — only allowed once the retention period has expired. */
export const adminPurgeLiveGreeting = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { animationId: string; confirm: string; allowBeforeRetention?: boolean }) => {
    if (!input?.animationId) throw new Error("animationId is required");
    return { animationId: input.animationId, ...parseManualInputSync(input) };
  })
  .handler(async ({ data, context }) => {
    await assertLive(context.userId, "live_delete");
    const { getAdmin } = await import("./deleted-cards.server");
    const { adminManualPurge } = await import("@/lib/cleanup/manual.server");
    const supabaseAdmin = await getAdmin();

    const { data: row } = await supabaseAdmin
      .from("live_card_animations")
      .select("id, user_id, prompt, deleted_at, purge_after, session_id")
      .eq("id", data.animationId)
      .maybeSingle();
    if (!row) throw new Error("animation_not_found");
    // This page never allowed early removal; keep that rule.
    const {liveOrder}=await import("@/lib/live-cards/retention.server");
    const order=await liveOrder(row.user_id,row.session_id);
    if(!order || order.lifecycle_version!==1) throw new Error("legacy_order_requires_explicit_deletion");
    return adminManualPurge({
      type: "live_order",
      id: order.id,
      actorUserId: context.userId,
      affectedUserId: row.user_id,
      allowBeforeRetention: false,
      auditAction: "live_greeting.purged",
      auditEntityType: "live_card_animation",
    });
  });

/**
 * Hands an already generated live greeting card to its owner — or to another
 * account chosen by e-mail. Nothing is generated again: this repeats only the
 * delivery step, so a card that failed at the last moment is never lost.
 */
export const adminDeliverLiveGreeting = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { animationId: string; email?: string }) => {
    if (!input?.animationId) throw new Error("animationId is required");
    return {
      animationId: String(input.animationId),
      email: String(input?.email ?? "").trim().toLowerCase().slice(0, 200),
    };
  })
  .handler(async ({ data, context }) => {
    await assertLive(context.userId, "live_recover");
    const { getAdmin, recordAdminAction } = await import("./deleted-cards.server");
    const { deliverLiveGreeting } = await import("@/lib/live-cards/lifecycle.server");
    const supabaseAdmin = await getAdmin();

    let targetUserId: string | null = null;
    if (data.email) {
      // The chosen account is resolved by its e-mail address.
      for (let page = 1; page <= 10 && !targetUserId; page += 1) {
        const { data: list } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 200 });
        const users = list?.users ?? [];
        const found = users.find((u) => (u.email ?? "").toLowerCase() === data.email);
        if (found) targetUserId = found.id;
        if (users.length < 200) break;
      }
      if (!targetUserId) throw new Error("user_not_found");
    }

    const result = await deliverLiveGreeting({
      animationId: data.animationId,
      targetUserId,
      actorUserId: context.userId,
    });

    await recordAdminAction({
      actorUserId: context.userId,
      action: result.alreadyDelivered ? "live_greeting.redelivered" : "live_greeting.delivered",
      entityType: "live_card_animation",
      entityId: data.animationId,
      affectedUserId: result.userId,
      next: { user_id: result.userId, email: data.email || null },
    });
    return result;
  });

/**
 * Returns an already generated live greeting card to its owner without
 * finishing it: the card appears in the person's "unfinished live greeting
 * cards" so they can add the greeting themselves. Nothing is generated again.
 */
export const adminReturnLiveGreetingToUser = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { animationId: string; email?: string }) => {
    if (!input?.animationId) throw new Error("animationId is required");
    return {
      animationId: String(input.animationId),
      email: String(input?.email ?? "").trim().toLowerCase().slice(0, 200),
    };
  })
  .handler(async ({ data, context }) => {
    await assertLive(context.userId, "live_recover");
    const { getAdmin, recordAdminAction } = await import("./deleted-cards.server");
    const { logLiveCardEvent } = await import("@/lib/live-cards/lifecycle.server");
    const supabaseAdmin = await getAdmin();

    const { data: row } = await supabaseAdmin
      .from("live_card_animations")
      .select("id, user_id, status, title, storage_path")
      .eq("id", data.animationId)
      .maybeSingle();
    if (!row) throw new Error("animation_not_found");
    if (row.status !== "ready" || !row.storage_path) throw new Error("generation_incomplete");

    let targetUserId = row.user_id;
    if (data.email) {
      let found: string | null = null;
      for (let page = 1; page <= 10 && !found; page += 1) {
        const { data: list } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 200 });
        const users = list?.users ?? [];
        const match = users.find((u) => (u.email ?? "").toLowerCase() === data.email);
        if (match) found = match.id;
        if (users.length < 200) break;
      }
      if (!found) throw new Error("user_not_found");
      targetUserId = found;
    }

    if (targetUserId !== row.user_id) throw new Error("order_owner_mismatch");
    const {changeAnimationTrash}=await import("@/lib/live-cards/retention.server");
    await changeAnimationTrash(row.id,context.userId,true);

    try {
      await supabaseAdmin.from("notification_jobs").insert({
        user_id: targetUserId,
        notification_type: "live_card.returned",
        channel: "in_app",
        status: "pending",
        payload: { animation_id: row.id, title: row.title ?? null } as never,
      });
    } catch {
      /* a missing notification must never lose the card */
    }

    await logLiveCardEvent({
      actorUserId: context.userId,
      ownerUserId: targetUserId,
      animationId: row.id,
      stage: "assigned_to_user",
      detail: { returned_as_draft: true },
    });
    await recordAdminAction({
      actorUserId: context.userId,
      action: "live_greeting.returned_to_user",
      entityType: "live_card_animation",
      entityId: row.id,
      affectedUserId: targetUserId,
      next: { user_id: targetUserId, email: data.email || null, finalized: false },
    });
    return { ok: true, userId: targetUserId };
  });
