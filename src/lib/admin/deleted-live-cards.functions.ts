import { createServerFn } from "@tanstack/react-start";
import { parseManualInput as parseManualInputSync } from "@/lib/cleanup/manual-input";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** One photograph of a deleted photo-only draft. */
export type DeletedLiveDraftPhoto = { id: string; faces: number; active: boolean; url: string | null };

/**
 * One deleted source image of the Live Greeting Cards section, or one deleted
 * draft that holds only uploaded photographs (kind "photos": id is the order
 * id, one row per project, never listed when the project has a picture).
 */
export type DeletedLiveCardRow = {
  id: string;
  kind: "image" | "photos";
  session_key: string | null;
  photos: DeletedLiveDraftPhoto[];
  prompt: string;
  prompt_en: string | null;
  aspect_ratio: string | null;
  source: string | null;
  user_id: string;
  user_email: string | null;
  created_at: string;
  deleted_at: string | null;
  purge_after: string | null;
  image_url: string | null;
  lifecycle: Awaited<ReturnType<typeof import("@/lib/live-cards/retention.server")["liveLifecycleSummary"]>>;
  storage_files: import("./user-live-cards.functions").AdminLiveStorageFile[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Deleted orders examined for photo-only drafts, and drafts shown, per page load. */
const DRAFT_SCAN = 300;
const DRAFT_LIMIT = 100;

/** Live Cards staff permission of the signed-in caller; the role alone gives none. */
async function assertLive(userId: string, permission: import("./live-orders/model").LivePermission) {
  return (await import("./live-orders/orders.server")).requireLive(userId, permission);
}

/** Every deleted live-card source image with owner, dates and a preview link. */
export const listDeletedLiveCards = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<DeletedLiveCardRow[]> => {
    const rights = await assertLive(context.userId, "live_view");
    const showMedia = rights.superAdmin || rights.permissions.includes("live_media");
    const { getAdmin } = await import("./deleted-cards.server");
    const supabaseAdmin = await getAdmin();

    const { data, error } = await supabaseAdmin
      .from("live_greeting_cards")
      .select(
        "id, prompt, prompt_en, aspect_ratio, source, user_id, created_at, deleted_at, purge_after, storage_bucket, storage_path, session_id, permanently_deleted_at",
      )
      .not("deleted_at", "is", null)
      .order("deleted_at", { ascending: false })
      .limit(300);
    if (error) throw new Error(error.message);

    const emails = new Map<string, string | null>();
    const rows: DeletedLiveCardRow[] = [];
    for (const row of data ?? []) {
      let imageUrl: string | null = null;
      if (showMedia && !row.permanently_deleted_at && row.storage_bucket && row.storage_path) {
        imageUrl = await (await import("@/lib/live-cards/storage.server")).signLiveFile(row.storage_bucket, row.storage_path, 600);
      }
      if (!emails.has(row.user_id)) {
        const { data: u } = await supabaseAdmin.auth.admin.getUserById(row.user_id);
        emails.set(row.user_id, u?.user?.email ?? null);
      }
      rows.push({
        id: row.id,
        kind: "image",
        session_key: row.session_id,
        photos: [],
        prompt: row.prompt ?? "",
        prompt_en: row.prompt_en ?? null,
        aspect_ratio: row.aspect_ratio ?? null,
        source: row.source ?? null,
        user_id: row.user_id,
        user_email: emails.get(row.user_id) ?? null,
        created_at: row.created_at,
        deleted_at: row.deleted_at,
        purge_after: row.purge_after,
        image_url: imageUrl,
        lifecycle: await (await import("@/lib/live-cards/retention.server")).liveLifecycleSummary(row.user_id,row.session_id),
        storage_files: await (await import("@/lib/live-cards/retention.server")).liveStoredFileSummary(row.storage_bucket,row.storage_path),
      });
    }

    // Deleted drafts that hold only photographs: the same order record, listed
    // once, and only while the project has neither a picture nor an animation.
    const { data: sessions, error: sessionError } = await supabaseAdmin
      .from("live_card_attempt_sessions")
      .select("id, user_id, session_key, created_at, deleted_at, recovery_deadline")
      .not("deleted_at", "is", null)
      .is("permanently_deleted_at", null)
      .order("deleted_at", { ascending: false })
      .limit(DRAFT_SCAN);
    if (sessionError) throw new Error(sessionError.message);
    const deleted = sessions ?? [];
    const withPhotos = new Set<string>();
    const taken = new Set<string>();
    for (let i = 0; i < deleted.length; i += 100) {
      const part = deleted.slice(i, i + 100);
      const photoRead = await supabaseAdmin.from("live_card_photos").select("order_id").in("order_id", part.map((s) => s.id)).limit(5000);
      if (photoRead.error) throw new Error(photoRead.error.message);
      for (const p of photoRead.data ?? []) withPhotos.add(p.order_id);
      const keys = part.map((s) => s.session_key).filter((k) => UUID.test(k));
      if (!keys.length) continue;
      const [cards, animations] = await Promise.all([
        supabaseAdmin.from("live_greeting_cards").select("session_id").in("session_id", keys).limit(5000),
        supabaseAdmin.from("live_card_animations").select("session_id").in("session_id", keys).limit(5000),
      ]);
      if (cards.error || animations.error) throw new Error((cards.error ?? animations.error)?.message ?? "unavailable");
      for (const c of [...(cards.data ?? []), ...(animations.data ?? [])]) if (c.session_id) taken.add(String(c.session_id));
    }
    const drafts = deleted.filter((s) => withPhotos.has(s.id) && !taken.has(s.session_key)).slice(0, DRAFT_LIMIT);
    if (drafts.length) {
      const { liveOrderDetails } = await import("./live-orders/orders.server");
      const { liveLifecycleSummary } = await import("@/lib/live-cards/retention.server");
      for (const draft of drafts) {
        // Records only: links are signed just for files recorded as present, with the private-files permission.
        const details = await liveOrderDetails(draft.user_id, draft.session_key, showMedia).catch(() => null);
        const files = (details?.files ?? []).filter((f) => f.role === "photo");
        const photos: DeletedLiveDraftPhoto[] = (details?.photos ?? []).map((p) => ({
          id: p.id,
          faces: p.faces,
          active: p.active,
          url: files.find((f) => f.itemId === p.id)?.url ?? null,
        }));
        if (!emails.has(draft.user_id)) {
          const { data: u } = await supabaseAdmin.auth.admin.getUserById(draft.user_id);
          emails.set(draft.user_id, u?.user?.email ?? null);
        }
        rows.push({
          id: draft.id,
          kind: "photos",
          session_key: draft.session_key,
          photos,
          prompt: "",
          prompt_en: null,
          aspect_ratio: null,
          source: null,
          user_id: draft.user_id,
          user_email: emails.get(draft.user_id) ?? null,
          created_at: draft.created_at,
          deleted_at: draft.deleted_at,
          purge_after: draft.recovery_deadline,
          image_url: (photos.find((p) => p.active && p.url) ?? photos.find((p) => p.url))?.url ?? null,
          lifecycle: await liveLifecycleSummary(draft.user_id, draft.session_key),
          storage_files: files.map((f) => ({
            role: "source" as const,
            provider: f.provider,
            object_key: f.key,
            r2_status: f.provider === "r2" ? f.primaryRaw ?? "missing_record" : null,
            b2_status: f.provider === "r2" ? f.backup : null,
            size_bytes: f.sizeBytes,
            checksum_match: f.checksumMatch,
            b2_verified_at: f.backupVerifiedAt,
            b2_error: f.backupError,
          })),
        });
      }
      rows.sort((a, b) => ((a.deleted_at ?? "") < (b.deleted_at ?? "") ? 1 : -1));
    }
    return rows;
  });

/**
 * Restores a deleted photo-only draft for its owner through the existing staff
 * restore: same order and dates, refused when its files are gone, and written
 * to the Activity Log either way.
 */
export const restoreDeletedLiveDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { userId: string; sessionKey: string }) => {
    const userId = String(input?.userId ?? "");
    const sessionKey = String(input?.sessionKey ?? "").slice(0, 64);
    if (!UUID.test(userId) || !sessionKey) throw new Error("not_found");
    return { userId, sessionKey };
  })
  .handler(async ({ data, context }): Promise<{ ok: true } | { ok: false; code: string }> => {
    const api = await import("./live-orders/orders.server");
    await api.requireLive(context.userId, "live_recover");
    try {
      await api.restoreLiveOrder(context.userId, data.userId, data.sessionKey);
      return { ok: true };
    } catch (err) {
      const { liveErrorCode } = await import("./live-orders/model");
      return { ok: false, code: liveErrorCode(err instanceof Error ? err.message : "") };
    }
  });

/** Puts the source image back into the owner's live greeting card session. */
export const restoreDeletedLiveCard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { cardId: string }) => {
    if (!input?.cardId) throw new Error("cardId is required");
    return { cardId: input.cardId };
  })
  .handler(async ({ data, context }) => {
    await assertLive(context.userId, "live_recover");
    const {getAdmin}=await import("./deleted-cards.server");
    const db=await getAdmin();
    const r=await db.from("live_greeting_cards").select("user_id,session_id").eq("id",data.cardId).single();
    if(r.error)throw new Error(r.error.message);
    return (await import("@/lib/live-cards/retention.server")).restoreLiveMedia("live_card",data.cardId,r.data.user_id,r.data.session_id,context.userId);
  });

/** Irreversible removal of the record and every stored file. */
export const purgeDeletedLiveCard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { cardId: string; confirm: string; allowBeforeRetention?: boolean }) => {
    if (!input?.cardId) throw new Error("cardId is required");
    return { cardId: input.cardId, ...parseManualInputSync(input) };
  })
  .handler(async ({ data, context }) => {
    await assertLive(context.userId, "live_delete");
    const { getAdmin } = await import("./deleted-cards.server");
    const { adminManualPurge } = await import("@/lib/cleanup/manual.server");
    const supabaseAdmin = await getAdmin();

    const { data: card } = await supabaseAdmin
      .from("live_greeting_cards")
      .select("id, user_id, prompt, session_id")
      .eq("id", data.cardId)
      .maybeSingle();
    if (!card) throw new Error("card_not_found");

    const {liveOrder}=await import("@/lib/live-cards/retention.server");
    const order=await liveOrder(card.user_id,card.session_id);
    if(!order || order.lifecycle_version!==1) throw new Error("legacy_order_requires_explicit_deletion");
    return adminManualPurge({
      type: "live_order",
      id: order.id,
      actorUserId: context.userId,
      affectedUserId: card.user_id,
      allowBeforeRetention: data.allowBeforeRetention === true,
      auditAction: "live_card_image.purged",
      auditEntityType: "live_greeting_card",
    });
  });
