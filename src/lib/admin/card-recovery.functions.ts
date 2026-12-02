import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { MANUAL_CONFIRM_WORD } from "@/lib/cleanup/manual-input";
import type { FileInventory, Restorable } from "./card-storage";

export type RecoverableCardRow = {
  id: string;
  user_id: string;
  title: string | null;
  status: string;
  state: "in_progress" | "completed" | "downloaded" | "shared" | "deleted" | "recovered" | "draft";
  /** "draft" rows come from user_card_drafts and are read-only here. */
  kind: "card" | "draft";
  /** For drafts: the card the draft was created from. */
  source_card_id: string | null;
  deleted_at: string | null;
  delivered_at: string | null;
  purge_after: string | null;
  recovered_at: string | null;
  created_at: string;
  /** First download or share from recorded timestamps; null = not recorded. */
  event_at: string | null;
  /** Why there is no deadline, when none could be derived from records. */
  missing: string | null;
  has_final: boolean;
  is_shared: boolean;
  recoverable: boolean;
  /** Physically checked storage (R2/B2/legacy), never inferred from the row. */
  storage: { original: FileInventory | null; final: FileInventory | null; verdict: Restorable };
  can_purge: boolean;
};

const uuid = z.string().trim().regex(/^[0-9a-f-]{36}$/i, "invalid_id");

/** Finds Create Cards by User ID or Card ID (or, without a query, the latest retained ones). */
export const findRecoverableCards = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ query: z.union([uuid, z.literal("")]) }).parse(d))
  .handler(async ({ data, context }): Promise<RecoverableCardRow[]> => {
    const { assertCanRecoverCards, getAdmin, recordAdminAction } = await import("./deleted-cards.server");
    const { planCardDeadline } = await import("@/lib/greeting-card/retention");
    await assertCanRecoverCards(context.userId);
    const { inspectCard } = await import("./card-storage.server");
    const db = await getAdmin();
    let q = db
      .from("user_greeting_cards")
      .select("id, user_id, title, status, created_at, deleted_at, delivered_at, purge_after, recovered_at, retention_started_at, is_shared, storage_bucket, storage_path, final_storage_bucket, final_storage_path");
    // No status/date filter: every card of every age is listed; physical storage decides actions.
    if (data.query) q = q.or(`id.eq.${data.query},user_id.eq.${data.query}`);
    const { data: rows, error } = await q.order("created_at", { ascending: false }).limit(data.query ? 200 : 500);
    if (error) throw new Error(error.message);
    const purger = await isAdminOrSuper(context.userId);
    await recordAdminAction({ actorUserId: context.userId, action: "user_card.recovery_search", entityType: "user_greeting_card", next: { query: data.query || "(retained)", results: rows?.length ?? 0 } });
    const now = new Date();
    const storage = await Promise.all((rows ?? []).map((r) => inspectCard(r)));
    const cards: RecoverableCardRow[] = (rows ?? []).map((r, i) => {
      const plan = planCardDeadline(r, 1, 1);
      return {
      id: r.id,
      kind: "card" as const,
      source_card_id: null,
      user_id: r.user_id,
      title: r.title,
      status: r.status,
      state: r.deleted_at ? "deleted" : r.recovered_at ? "recovered" : r.is_shared ? "shared" : r.delivered_at || r.status === "delivered" ? "downloaded" : r.status === "preview" ? "in_progress" : "completed",
      deleted_at: r.deleted_at,
      delivered_at: r.delivered_at,
      purge_after: r.purge_after,
      recovered_at: r.recovered_at,
      created_at: r.created_at,
      event_at: plan.completedStart,
      missing: r.purge_after ? null : plan.missing ?? "no_deadline_recorded",
      has_final: !!r.final_storage_path,
      is_shared: !!r.is_shared,
      // Any physically stored card can be restored, whatever its age or status.
      recoverable: storage[i]!.verdict === "final" || storage[i]!.verdict === "original_only",
      storage: storage[i]!,
      can_purge: purger,
    };
    });
    // Create Card drafts with files still stored are listed too (read-only:
    // their own retention and deletion rules stay unchanged). A draft whose
    // image is already shown as a card row is skipped to avoid duplicates.
    let dq = db
      .from("user_card_drafts")
      .select("id, user_id, prompt, storage_bucket, storage_path, source_card_id, created_at, deleted_at, purge_after");
    if (data.query) dq = dq.or(`id.eq.${data.query},user_id.eq.${data.query},source_card_id.eq.${data.query}`);
    const { data: drafts, error: dErr } = await dq.order("created_at", { ascending: false }).limit(data.query ? 200 : 500);
    if (dErr) throw new Error(dErr.message);
    const cardIds = new Set(cards.map((c) => c.id));
    const cardPaths = new Set((rows ?? []).flatMap((r) => [r.storage_path, r.final_storage_path]).filter(Boolean));
    const uniqueDrafts = (drafts ?? []).filter(
      (d) => !(d.source_card_id && cardIds.has(d.source_card_id)) && !(d.storage_path && cardPaths.has(d.storage_path)),
    );
    const draftStorage = await Promise.all(
      uniqueDrafts.map((d) => inspectCard({ storage_bucket: d.storage_bucket, storage_path: d.storage_path, final_storage_bucket: null, final_storage_path: null })),
    );
    const draftRows: RecoverableCardRow[] = uniqueDrafts
      .map((d, i) => ({
        id: d.id,
        kind: "draft" as const,
        source_card_id: d.source_card_id,
        user_id: d.user_id ?? "",
        title: d.prompt ? d.prompt.slice(0, 80) : null,
        status: "draft",
        state: "draft" as const,
        deleted_at: d.deleted_at,
        delivered_at: null,
        purge_after: d.purge_after,
        recovered_at: null,
        created_at: d.created_at,
        event_at: null,
        missing: d.purge_after ? null : "draft",
        has_final: false,
        is_shared: false,
        recoverable: false,
        storage: draftStorage[i]!,
        can_purge: false,
      }))
      .filter((d) => d.storage.verdict !== "none");
    return [...cards, ...draftRows].sort((a, b) => b.created_at.localeCompare(a.created_at));
  });

/** Restores one card for its owner within the deadline. Free; logged. */
export const recoverCard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ cardId: uuid, reason: z.string().trim().max(300).optional() }).parse(d))
  .handler(async ({ data, context }) => {
    const { assertCanRecoverCards, recoverCardForOwner, getAdmin, recordAdminAction } = await import("./deleted-cards.server");
    await assertCanRecoverCards(context.userId);
    const { inspectCard, repairCopies } = await import("./card-storage.server");
    const db = await getAdmin();
    const { data: row, error } = await db.from("user_greeting_cards").select("id, user_id, storage_bucket, storage_path, final_storage_bucket, final_storage_path").eq("id", data.cardId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) throw new Error("card_not_found");
    // Physical check first: never restore a card whose files are gone.
    const inv = await inspectCard(row);
    if (inv.verdict === "none") throw new Error("Card file is no longer available in storage.");
    if (inv.verdict === "unknown") throw new Error("storage_check_unavailable");
    const repairs = (await Promise.all([repairCopies(inv.final), repairCopies(inv.original)])).filter(Boolean);
    const res = await recoverCardForOwner(data.cardId, context.userId, data.reason || null);
    await recordAdminAction({ actorUserId: context.userId, action: "user_card.recovery_storage", entityType: "user_greeting_card", entityId: row.id, affectedUserId: row.user_id, next: { verdict: inv.verdict, repairs } });
    return { ...res, verdict: inv.verdict, repairs: repairs as string[] };
  });

async function isAdminOrSuper(userId: string): Promise<boolean> {
  const { getAdmin } = await import("./deleted-cards.server");
  const db = await getAdmin();
  const [a, s] = await Promise.all([
    db.rpc("has_role", { _user_id: userId, _role: "admin" }),
    db.rpc("has_role", { _user_id: userId, _role: "super_admin" }),
  ]);
  return a.data === true || s.data === true;
}

/**
 * Admin/Super Admin only: permanently delete one card (R2 + every B2 version,
 * or the legacy copy) through the verified cleanup engine. The record is
 * removed only after every file is verified gone; partial failures stay
 * recorded and can be retried by running this again.
 */
export const purgeCardPermanently = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ cardId: uuid, confirm: z.literal(MANUAL_CONFIRM_WORD) }).parse(d))
  .handler(async ({ data, context }) => {
    if (!(await isAdminOrSuper(context.userId))) throw new Error("forbidden");
    const { getAdmin } = await import("./deleted-cards.server");
    const { adminManualPurge } = await import("@/lib/cleanup/manual.server");
    const db = await getAdmin();
    const { data: card } = await db.from("user_greeting_cards").select("id, user_id").eq("id", data.cardId).maybeSingle();
    if (!card) throw new Error("card_not_found");
    // Explicit, confirmed admin deletion: move a not-yet-retained card into the
    // trash and revoke an active link so the verified engine may remove it.
    // On partial failure the card stays in the trash and a rerun continues.
    const { data: full } = await db.from("user_greeting_cards").select("deleted_at, retention_started_at, is_shared, share_slug").eq("id", card.id).maybeSingle();
    if (full && (!full.deleted_at || full.is_shared)) {
      const { recordAdminAction } = await import("./deleted-cards.server");
      const patch: { deleted_at?: string; deleted_by?: string; is_shared?: boolean } = {};
      if (!full.deleted_at) Object.assign(patch, { deleted_at: new Date().toISOString(), deleted_by: context.userId });
      if (full.is_shared) Object.assign(patch, { is_shared: false });
      const { error: upd } = await db.from("user_greeting_cards").update(patch).eq("id", card.id);
      if (upd) throw new Error(upd.message);
      await recordAdminAction({ actorUserId: context.userId, action: "user_card.purge_prepared", entityType: "user_greeting_card", entityId: card.id, affectedUserId: card.user_id, previous: { deleted_at: full.deleted_at, is_shared: full.is_shared, share_slug: full.share_slug }, next: patch });
    }
    return adminManualPurge({ type: "card", id: card.id, actorUserId: context.userId, affectedUserId: card.user_id, allowBeforeRetention: true, auditAction: "user_card.purged", auditEntityType: "user_greeting_card" });
  });

export type RecoveryGrantRow = { user_id: string; email: string | null; granted_at: string };

async function assertAdminOnly(userId: string) {
  if (!(await isAdminOrSuper(userId))) throw new Error("forbidden");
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

/** Short-lived signed URL for a card's thumbnail: final image with text, else the original. */
export const getCardThumbnail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ cardId: uuid, draft: z.boolean().optional() }).parse(d))
  .handler(async ({ data, context }): Promise<{ url: string | null; kind: "final" | "original" | null }> => {
    const { assertCanRecoverCards, getAdmin } = await import("./deleted-cards.server");
    await assertCanRecoverCards(context.userId);
    const { signedCustomerUrl } = await import("@/lib/storage/customer-files.server");
    const db = await getAdmin();
    if (data.draft) {
      const { data: d } = await db.from("user_card_drafts").select("storage_bucket, storage_path").eq("id", data.cardId).maybeSingle();
      const url = d ? await signedCustomerUrl(d.storage_bucket, d.storage_path, 600).catch(() => null) : null;
      return url ? { url, kind: "original" } : { url: null, kind: null };
    }
    const { data: row, error } = await db.from("user_greeting_cards").select("storage_bucket, storage_path, final_storage_bucket, final_storage_path").eq("id", data.cardId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) return { url: null, kind: null };
    const fin = await signedCustomerUrl(row.final_storage_bucket, row.final_storage_path, 600).catch(() => null);
    if (fin) return { url: fin, kind: "final" };
    const orig = await signedCustomerUrl(row.storage_bucket, row.storage_path, 600).catch(() => null);
    return orig ? { url: orig, kind: "original" } : { url: null, kind: null };
  });
