// Admin → User Live Cards: server-only reads and actions. Everything here
// reuses the existing order lifecycle (change_live_order_trash,
// restore_legacy_live_media) and the recorded storage placements; no file is
// read, probed, moved or deleted.

import {
  LIVE_PERMISSIONS,
  NO_LIVE_RIGHTS,
  PAGE_SIZE,
  isUuid,
  liveErrorCode,
  mayLive,
  type CopyState,
  type LiveAnimation,
  type LiveFile,
  type LiveGrantRow,
  type LiveImage,
  type LiveOrderDetails,
  type LiveOrderRow,
  type LivePermission,
  type LiveRights,
  type LiveStage,
  type PrimaryState,
  type SearchField,
} from "./model";

/** Signed media links handed to staff live this long. */
const MEDIA_LINK_SECONDS = 600;

type Json = Record<string, unknown>;

async function service() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

const known = (value: string): value is LivePermission => (LIVE_PERMISSIONS as readonly string[]).includes(value);
const text = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
const count = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);

/** Rights of one signed-in user, read fresh on every request. Unreadable rights are no rights. */
export async function liveRights(userId: string): Promise<LiveRights> {
  try {
    const { staffStanding } = await import("@/lib/admin/generators/permissions.server");
    const standing = await staffStanding(userId);
    if (standing.superAdmin) return { superAdmin: true, role: "super_admin", permissions: [...LIVE_PERMISSIONS] };
    if (!standing.role) return NO_LIVE_RIGHTS;
    return { superAdmin: false, role: standing.role, permissions: standing.permissions.filter(known) };
  } catch (err) {
    console.error("Live Cards staff rights could not be read; nothing is allowed.", err);
    return NO_LIVE_RIGHTS;
  }
}

/** Throws "forbidden" unless the caller holds the permission. */
export async function requireLive(userId: string, permission: LivePermission): Promise<LiveRights> {
  const rights = await liveRights(userId);
  if (!mayLive(rights, permission)) throw new Error("forbidden");
  return rights;
}

export async function listLiveGrants(): Promise<LiveGrantRow[]> {
  const { listStaffGrants } = await import("@/lib/admin/generators/permissions.server");
  return listStaffGrants(LIVE_PERMISSIONS);
}

export async function setLiveGrant(actor: string, userId: string, permission: LivePermission, grant: boolean): Promise<void> {
  const { setStaffGrant } = await import("@/lib/admin/generators/permissions.server");
  await setStaffGrant(actor, userId, permission, grant, "live_card");
}

export interface LiveSearch {
  field: SearchField | null;
  value: string;
  stage: LiveStage | "deleted_any" | null;
  page: number;
}

/** One page of orders plus the exact number of matches. Search runs in the database. */
export async function searchLiveOrders(search: LiveSearch): Promise<{ rows: LiveOrderRow[]; total: number }> {
  const value = search.value.trim();
  const field = value ? search.field : null;
  if ((field === "user" || field === "card") && !isUuid(value)) throw new Error("invalid_search");
  if (field === "email" && !value.includes("@")) throw new Error("invalid_search");
  const db = await service();
  const { data, error } = await db.rpc("admin_live_orders", {
    _user: field === "user" ? value : null,
    _email: field === "email" ? value : null,
    _id: field === "card" ? value : null,
    _stage: search.stage,
    _limit: PAGE_SIZE,
    _offset: Math.max(0, search.page) * PAGE_SIZE,
  } as never);
  if (error) {
    console.error("Live Card orders could not be listed:", error.message);
    throw new Error("unavailable");
  }
  const body = (data ?? {}) as { total?: unknown; rows?: unknown };
  const rows = Array.isArray(body.rows) ? (body.rows as Json[]) : [];
  return {
    total: count(body.total),
    rows: rows.map((r) => ({
      userId: String(r["user_id"]),
      email: text(r["email"]),
      key: String(r["key"]),
      orderId: text(r["order_id"]),
      managed: r["lifecycle_version"] === 1,
      stage: String(r["stage"]) as LiveStage,
      images: count(r["images"]),
      animations: count(r["animations"]),
      photos: count(r["photos"]),
      createdAt: text(r["created_at"]),
      updatedAt: text(r["updated_at"]),
      pending: count(r["pending"]),
      running: count(r["running"]),
      ready: count(r["ready"]),
      failed: count(r["failed"]),
      review: count(r["review"]),
      finalized: count(r["finalized"]),
      durationSeconds: typeof r["duration_seconds"] === "number" ? r["duration_seconds"] : null,
      firstDeliveredAt: text(r["first_delivered_at"]),
      deliveryChannel: text(r["delivery_channel"]),
      retentionDeadline: text(r["retention_deadline"]),
      deletedAt: text(r["deleted_at"]),
      deletedItems: count(r["deleted_items"]),
      items: count(r["items"]),
      recoveryDeadline: text(r["recovery_deadline"]),
      recoveryHoldUntil: text(r["recovery_hold_until"]),
      recoverable: r["recoverable"] === true,
      providers: Array.isArray(r["providers"]) ? (r["providers"] as unknown[]).map(String) : [],
      r2Files: count(r["r2_files"]),
      r2Recorded: count(r["r2_recorded"]),
      b2Verified: count(r["b2_verified"]),
      b2Failed: count(r["b2_failed"]),
    })),
  };
}

function fileOf(raw: Json): Omit<LiveFile, "url"> & { bucket: string; removed: boolean } {
  const bucket = String(raw["bucket"]);
  const removed = raw["removed"] === true;
  const base = {
    role: String(raw["role"]) as LiveFile["role"],
    itemId: String(raw["item_id"]),
    key: String(raw["key"]),
    bucket,
    removed,
  };
  if (bucket !== "r2") {
    const recorded = raw["legacy_recorded"] === true;
    return {
      ...base,
      provider: "legacy",
      primary: removed ? "deleted" : recorded ? "recorded" : "no_record",
      primaryRaw: null,
      backup: "none",
      backupError: null,
      backupVerifiedAt: null,
      sizeBytes: typeof raw["legacy_size"] === "number" ? raw["legacy_size"] : null,
      checksum: null,
      checksumMatch: null,
    };
  }
  const r2 = (raw["r2"] ?? null) as Json | null;
  const b2 = (raw["b2"] ?? null) as Json | null;
  const r2Status = text(r2?.["status"]);
  const b2Status = text(b2?.["status"]);
  const primary: PrimaryState = removed || r2Status === "deleted" ? "deleted" : !r2 ? "no_record" : r2Status === "present" ? "recorded" : "other";
  // An enqueued or unfinished copy is "pending"; only a recorded verification counts as verified.
  const backup: CopyState = !b2
    ? "not_started"
    : b2Status === "failed"
      ? "failed"
      : b2Status === "deleted"
        ? "deleted"
        : b2Status === "present" && text(b2["verified_at"])
          ? "verified"
          : "pending";
  const sum = text(r2?.["checksum"]);
  const copySum = text(b2?.["checksum"]);
  return {
    ...base,
    provider: "r2",
    primary,
    primaryRaw: r2Status,
    backup,
    backupError: backup === "failed" ? text(b2?.["error"]) : null,
    backupVerifiedAt: text(b2?.["verified_at"]),
    sizeBytes: typeof r2?.["size"] === "number" ? (r2["size"] as number) : null,
    checksum: sum,
    checksumMatch: sum && copySum ? sum === copySum : null,
  };
}

async function readDetails(userId: string, key: string): Promise<{ details: Omit<LiveOrderDetails, "files" | "mediaAllowed">; files: Array<ReturnType<typeof fileOf>> } | null> {
  const db = await service();
  const { data, error } = await db.rpc("admin_live_order_details", { _user: userId, _key: key } as never);
  if (error) {
    console.error("Live Card order details could not be read:", error.message);
    throw new Error("unavailable");
  }
  const body = (data ?? {}) as Json;
  const cards = (Array.isArray(body["cards"]) ? body["cards"] : []) as Json[];
  const animations = (Array.isArray(body["animations"]) ? body["animations"] : []) as Json[];
  const photoRows = (Array.isArray(body["photos"]) ? body["photos"] : []) as Json[];
  // A project that holds only uploaded photographs is an order too.
  if (!cards.length && !animations.length && !photoRows.length) return null;
  const order = (body["order"] ?? null) as Json | null;
  const images: LiveImage[] = cards.map((c) => ({
    id: String(c["id"]),
    status: String(c["status"]),
    prompt: text(c["prompt"]),
    createdAt: String(c["created_at"]),
    deletedAt: text(c["deleted_at"]),
    purgeAfter: text(c["purge_after"]),
    removedAt: text(c["permanently_deleted_at"]),
  }));
  const anims: LiveAnimation[] = animations.map((a) => ({
    id: String(a["id"]),
    status: String(a["status"]),
    title: text(a["title"]),
    sourceCardId: text(a["source_card_id"]),
    prompt: text(a["prompt"]),
    durationSeconds: typeof a["duration_seconds"] === "number" ? a["duration_seconds"] : null,
    aspectRatio: text(a["aspect_ratio"]),
    generatorKey: text(a["generator_key"]),
    generatorModel: text(a["generator_model"]),
    errorCode: text(a["error_code"]),
    errorMessage: text(a["error_message"]),
    submissionState: text(a["submission_state"]),
    reviewRequired: a["review_required"] === true,
    reviewReason: text(a["review_reason"]),
    waitingSince: text(a["waiting_since"]),
    waitingUntil: text(a["waiting_until"]),
    greetingText: text(a["greeting_text"]),
    createdAt: String(a["created_at"]),
    completedAt: text(a["completed_at"]),
    finalizedAt: text(a["finalized_at"]),
    deliveredAt: text(a["delivered_at"]),
    deletedAt: text(a["deleted_at"]),
    purgeAfter: text(a["purge_after"]),
    removedAt: text(a["permanently_deleted_at"]),
  }));
  return {
    details: {
      userId,
      email: text(body["email"]),
      key,
      order: order
        ? {
            id: String(order["id"]),
            managed: order["lifecycle_version"] === 1,
            firstDeliveredAt: text(order["first_delivered_at"]),
            deliveryChannel: text(order["delivery_channel"]),
            retentionDeadline: text(order["retention_deadline"]),
            deletedAt: text(order["deleted_at"]),
            recoveryDeadline: text(order["recovery_deadline"]),
            recoveryHoldUntil: text(order["recovery_hold_until"]),
            purgeStartedAt: text(order["purge_started_at"]),
            removedAt: text(order["permanently_deleted_at"]),
            cleanupStatus: text(order["cleanup_status"]),
            cleanupError: text(order["cleanup_error"]),
          }
        : null,
      images,
      animations: anims,
      photos: photoRows.map((p) => ({
        id: String(p["id"]),
        active: p["active"] === true,
        faces: count(p["faces"]),
        createdAt: String(p["created_at"]),
        removedAt: text(p["removed_at"]),
      })),
    },
    files: ((Array.isArray(body["files"]) ? body["files"] : []) as Json[]).map(fileOf),
  };
}

/**
 * Records, lifecycle dates and recorded storage state of one order. Media
 * links are signed only for a caller holding the media permission, only for
 * files whose records say they exist, and expire after ten minutes.
 */
export async function liveOrderDetails(userId: string, key: string, withMedia: boolean): Promise<LiveOrderDetails | null> {
  const read = await readDetails(userId, key);
  if (!read) return null;
  const { signLiveFile } = withMedia ? await import("@/lib/live-cards/storage.server") : { signLiveFile: null };
  const files: LiveFile[] = await Promise.all(read.files.map(async ({ bucket, removed, ...file }) => {
    let url: string | null = null;
    if (signLiveFile && !removed && file.primary === "recorded") {
      try {
        url = await signLiveFile(bucket, file.key, MEDIA_LINK_SECONDS);
      } catch (err) {
        console.error("A Live Card media link could not be signed:", err);
      }
    }
    return { ...file, url };
  }));
  return { ...read.details, files, mediaAllowed: withMedia };
}

async function audit(actor: string, action: string, owner: string, key: string, detail: Json): Promise<void> {
  const { recordAdminAction } = await import("@/lib/admin/deleted-cards.server");
  try {
    await recordAdminAction({ actorUserId: actor, action, entityType: "live_card_order", entityId: key, affectedUserId: owner, next: detail });
  } catch (err) {
    console.error("Live Cards admin audit entry was not written:", err);
  }
}

export interface RestoreOutcome {
  restored: number;
  notRestored: number;
  /** Files of the restored order whose records do not confirm they exist. */
  unconfirmedFiles: number;
}

/**
 * Restores a deleted order for its original owner through the existing
 * lifecycle functions: same order, same IDs, original delivery and retention
 * dates, no generation, no charge. Refuses when every recorded file is
 * already gone, and records the result — success or refusal — in the audit log.
 */
export async function restoreLiveOrder(actor: string, userId: string, key: string): Promise<RestoreOutcome> {
  try {
    const before = await readDetails(userId, key);
    if (!before) throw new Error("not_found");
    const { details, files } = before;
    if (details.order?.removedAt || details.order?.purgeStartedAt) throw new Error("purge_in_progress");
    const live = files.filter((f) => !f.removed);
    if (files.length > 0 && live.every((f) => f.primary !== "recorded")) throw new Error("files_gone");

    let restored = 0;
    let notRestored = 0;
    if (details.order?.managed) {
      if (!details.order.deletedAt) throw new Error("not_deleted");
      const { changeLiveTrash } = await import("@/lib/live-cards/retention.server");
      await changeLiveTrash(userId, key, actor, true);
      restored = details.images.length + details.animations.length + details.photos.filter((p) => !p.removedAt).length;
    } else {
      // Orders from before the order lifecycle: each deleted item keeps its own deadline.
      const items: Array<{ kind: "live_card" | "live_animation"; id: string }> = [
        ...details.images.filter((i) => i.deletedAt && !i.removedAt).map((i) => ({ kind: "live_card" as const, id: i.id })),
        ...details.animations.filter((a) => a.deletedAt && !a.removedAt).map((a) => ({ kind: "live_animation" as const, id: a.id })),
      ];
      if (!items.length) throw new Error("not_deleted");
      const db = await service();
      let firstRefusal = "unavailable";
      for (const item of items) {
        const { error } = await db.rpc("restore_legacy_live_media", { _actor: actor, _kind: item.kind, _id: item.id } as never);
        if (error) {
          if (notRestored === 0) firstRefusal = error.message;
          notRestored += 1;
        } else {
          restored += 1;
        }
      }
      if (restored === 0) throw new Error(firstRefusal);
    }
    const unconfirmedFiles = live.filter((f) => f.primary !== "recorded").length;
    await audit(actor, "live_card.admin_restore", userId, key, { result: "restored", restored, not_restored: notRestored, unconfirmed_files: unconfirmedFiles });
    return { restored, notRestored, unconfirmedFiles };
  } catch (err) {
    const code = liveErrorCode(err instanceof Error ? err.message : "");
    if (code === "unavailable") console.error("Live Card order restore failed:", err);
    await audit(actor, "live_card.admin_restore_refused", userId, key, { result: "refused", reason: code });
    throw new Error(code);
  }
}

/**
 * Moves an order to the recycle bin under the existing rules (recoverable for
 * the approved period). The database refuses it while any generation of the
 * order is running, waiting or unresolved.
 */
export async function trashLiveOrder(actor: string, userId: string, key: string): Promise<void> {
  try {
    const { changeLiveTrash } = await import("@/lib/live-cards/retention.server");
    await changeLiveTrash(userId, key, actor, false);
  } catch (err) {
    const code = liveErrorCode(err instanceof Error ? err.message : "");
    if (code === "unavailable") console.error("Live Card order deletion failed:", err);
    await audit(actor, "live_card.admin_delete_refused", userId, key, { result: "refused", reason: code });
    throw new Error(code);
  }
}
