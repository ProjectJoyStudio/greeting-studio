import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export type RecoverableCardRow = {
  id: string;
  user_id: string;
  title: string | null;
  status: string;
  state: "active" | "downloaded" | "deleted" | "recovered";
  deleted_at: string | null;
  delivered_at: string | null;
  purge_after: string | null;
  recovered_at: string | null;
  has_final: boolean;
  recoverable: boolean;
};

const uuid = z.string().trim().regex(/^[0-9a-f-]{36}$/i, "invalid_id");

/** Finds Create Cards by User ID or Card ID with status and deadline. */
export const findRecoverableCards = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ query: uuid }).parse(d))
  .handler(async ({ data, context }): Promise<RecoverableCardRow[]> => {
    const { assertCanRecoverCards, getAdmin, recordAdminAction } = await import("./deleted-cards.server");
    const { recoveryDecision } = await import("@/lib/greeting-card/retention");
    await assertCanRecoverCards(context.userId);
    const db = await getAdmin();
    const { data: rows, error } = await db
      .from("user_greeting_cards")
      .select("id, user_id, title, status, deleted_at, delivered_at, purge_after, recovered_at, retention_started_at, final_storage_path")
      .or(`id.eq.${data.query},user_id.eq.${data.query}`)
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) throw new Error(error.message);
    await recordAdminAction({ actorUserId: context.userId, action: "user_card.recovery_search", entityType: "user_greeting_card", next: { query: data.query, results: rows?.length ?? 0 } });
    const now = new Date();
    return (rows ?? []).map((r) => ({
      id: r.id,
      user_id: r.user_id,
      title: r.title,
      status: r.status,
      state: r.deleted_at ? "deleted" : r.recovered_at ? "recovered" : r.delivered_at ? "downloaded" : "active",
      deleted_at: r.deleted_at,
      delivered_at: r.delivered_at,
      purge_after: r.purge_after,
      recovered_at: r.recovered_at,
      has_final: !!r.final_storage_path,
      recoverable: !r.recovered_at || !!r.deleted_at ? recoveryDecision(r, now) === "ok" : false,
    }));
  });

/** Restores one card for its owner within the deadline. Free; logged. */
export const recoverCard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ cardId: uuid, reason: z.string().trim().max(300).optional() }).parse(d))
  .handler(async ({ data, context }) => {
    const { assertCanRecoverCards, recoverCardForOwner } = await import("./deleted-cards.server");
    await assertCanRecoverCards(context.userId);
    return recoverCardForOwner(data.cardId, context.userId, data.reason || null);
  });

export type RecoveryGrantRow = { user_id: string; email: string | null; granted_at: string };

async function assertAdminOnly(userId: string) {
  const { getAdmin } = await import("./deleted-cards.server");
  const db = await getAdmin();
  const [a, s] = await Promise.all([
    db.rpc("has_role", { _user_id: userId, _role: "admin" }),
    db.rpc("has_role", { _user_id: userId, _role: "super_admin" }),
  ]);
  if (a.data !== true && s.data !== true) throw new Error("forbidden");
}

/** Assistants holding the restricted card-recovery permission. */
export const listRecoveryGrants = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<RecoveryGrantRow[]> => {
    await assertAdminOnly(context.userId);
    const { getAdmin } = await import("./deleted-cards.server");
    const db = await getAdmin();
    const { data, error } = await db.from("admin_permissions").select("user_id, granted_at").eq("permission", "card_recovery");
    if (error) throw new Error(error.message);
    return Promise.all((data ?? []).map(async (r) => {
      const { data: u } = await db.auth.admin.getUserById(r.user_id);
      return { user_id: r.user_id, email: u?.user?.email ?? null, granted_at: r.granted_at };
    }));
  });

/** Admin/Super Admin grant or revoke recovery for one Editor (assistant). */
export const setRecoveryGrant = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ userId: uuid, grant: z.boolean() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdminOnly(context.userId);
    const { getAdmin, recordAdminAction } = await import("./deleted-cards.server");
    const db = await getAdmin();
    if (data.grant) {
      const { data: isEditor } = await db.rpc("has_role", { _user_id: data.userId, _role: "editor" });
      if (isEditor !== true) throw new Error("assistant_must_be_editor");
      const { error } = await db.from("admin_permissions").upsert({ user_id: data.userId, permission: "card_recovery", granted_by: context.userId }, { onConflict: "user_id,permission" });
      if (error) throw new Error(error.message);
    } else {
      const { error } = await db.from("admin_permissions").delete().eq("user_id", data.userId).eq("permission", "card_recovery");
      if (error) throw new Error(error.message);
    }
    await recordAdminAction({ actorUserId: context.userId, action: data.grant ? "permission.card_recovery_granted" : "permission.card_recovery_revoked", entityType: "admin_permission", entityId: data.userId, affectedUserId: data.userId });
    return { ok: true as const };
  });
