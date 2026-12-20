// Server-only: keeps one independent reserve copy of a stored file.
//
// The working area (primary) is the only place customers ever read from. The
// reserve area (backup) receives an automatic, verified copy. A failed copy
// never touches the working file and never affects the customer's result.
//
// Nothing here ever switches customer traffic to the reserve area. Doing that
// stays a deliberate administrator decision, made elsewhere, later.

import { storageFor } from "./registry.server";
import { BACKUP_RETRY_LIMIT, backupRetryDelay, safeBackupError } from "./backup-policy";
import { isSystemBackupKey, enqueueSystemBackup, claimSystemBackup } from "./system-backup.server";
import { isSteppedBackupKey } from "./stepped-backup.server";
import type {
  StorageAdapter,
  StorageCheckResult,
  StorageProviderId,
  StorageRole,
} from "./types";

export type PlacementStatus =
  | "pending"
  | "copying"
  | "present"
  | "failed"
  | "deleting"
  | "deleted";

export interface BackupResult {
  ok: boolean;
  status: PlacementStatus;
  /** True when a verified copy already existed and nothing was copied again. */
  skipped?: boolean;
  error?: string;
  /** True when a copy in bounded steps is unfinished and will be continued (accounting documents only). */
  more?: boolean;
  /** SHA-256 of the DESTINATION object, freshly read back in this call. */
  checksum?: string;
  sizeBytes?: number;
}

/**
 * Appends one verification event to a placement's history without changing
 * its status: a temporary provider error never turns a valid copy "missing".
 */
export async function appendPlacementHistory(objectKey: string, provider: StorageProviderId, entry: Record<string, unknown>): Promise<void> {
  try {
    const existing = await placementOf(objectKey, provider);
    if (!existing) return;
    const history = Array.isArray(existing.backup_history) ? existing.backup_history : [];
    const client = await db();
    await client.from(TABLE).update({ backup_history: [...history, { at: new Date().toISOString(), ...entry }].slice(-20) }).eq("id", existing.id as string);
  } catch {
    // History is diagnostic only and must never break the caller.
  }
}

async function db() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as {
    from: (table: string) => any;
    rpc: (name: string, args?: Record<string, unknown>) => Promise<any>;
  };
}

const TABLE = "storage_placements";

/**
 * Keys that use the leased, SHA-256-verified, automatically retried backup
 * path: system files and customer files. Customer eligibility continues to
 * match claim_memory_book_backup; system files use conditional placement leases.
 */
export function isDurableBackupKey(objectKey: string): boolean {
  return isSystemBackupKey(objectKey) || /^users\/[^/]+\/memory-book\/[^/]+\/(working|completed)\//.test(objectKey)
    || /^users\/[0-9a-fA-F-]{36}\/standard-card\/[0-9a-fA-F-]{36}\/(source|working|completed)\//.test(objectKey)
    || /^users\/[0-9a-fA-F-]{36}\/live-card\/[0-9a-fA-F-]{36}\/(source|working|completed)\//.test(objectKey)
    || /^users\/[0-9a-fA-F-]{36}\/personal-video-greeting\/[0-9a-fA-F-]{36}\/(source|working|completed)\//.test(objectKey)
    || /^users\/[0-9a-fA-F-]{36}\/voices\/[0-9a-fA-F-]{36}\/[^/]+$/.test(objectKey);
}

/** One placement row, or null when this file was never recorded there. */
export async function placementOf(
  objectKey: string,
  provider: StorageProviderId,
): Promise<Record<string, unknown> | null> {
  const client = await db();
  const { data } = await client
    .from(TABLE)
    .select("*")
    .eq("object_key", objectKey)
    .eq("provider", provider)
    .maybeSingle();
  return (data as Record<string, unknown> | null) ?? null;
}

/** All recorded copies of one logical file. */
export async function placementsOf(objectKey: string): Promise<Array<Record<string, unknown>>> {
  const client = await db();
  const { data } = await client.from(TABLE).select("*").eq("object_key", objectKey);
  return (data ?? []) as Array<Record<string, unknown>>;
}

interface PlacementPatch {
  role: StorageRole;
  status: PlacementStatus;
  sizeBytes?: number | null;
  contentType?: string | null;
  verifiedAt?: string | null;
  lastBackupAt?: string | null;
  lastError?: string | null;
  bumpAttempts?: boolean;
  checksum?: string | null;
  transferState?: unknown;
}

/**
 * Writes exactly one row per file and provider. Repeating the same call can
 * never create a second record for the same physical copy.
 */
export async function writePlacement(
  objectKey: string,
  provider: StorageProviderId,
  patch: PlacementPatch,
): Promise<void> {
  const client = await db();
  const existing = await placementOf(objectKey, provider);
  const row: Record<string, unknown> = {
    object_key: objectKey,
    provider,
    role: patch.role,
    status: patch.status,
  };
  if (patch.sizeBytes !== undefined) row.size_bytes = patch.sizeBytes;
  if (patch.contentType !== undefined) row.content_type = patch.contentType;
  if (patch.verifiedAt !== undefined) row.verified_at = patch.verifiedAt;
  if (patch.lastBackupAt !== undefined) row.last_backup_at = patch.lastBackupAt;
  if (patch.lastError !== undefined) row.last_error = patch.lastError;
  if (patch.checksum !== undefined) row.checksum = patch.checksum;
  if (patch.transferState !== undefined) row.transfer_state = patch.transferState;
  const owner = /^users\/([^/]+)\/([^/]+)\/([^/]+)\//.exec(objectKey);
  if (owner && /^[0-9a-f-]{36}$/i.test(owner[1]) && /^[0-9a-f-]{36}$/i.test(owner[3])) {
    row.user_id = owner[1]; row.product = owner[2]; row.project_id = owner[3];
  }
  if (patch.status === "failed") row.retry_after = new Date(Date.now() + 60000 * Math.min(60, 2 ** Number(existing?.attempts ?? 0))).toISOString();
  if (patch.status === "present") row.retry_after = null;
  if (patch.bumpAttempts) row.attempts = Number(existing?.attempts ?? 0) + 1;

  if (existing) {
    const { error } = await client.from(TABLE).update(row).eq("id", existing.id as string);
    if (error) throw new Error("storage_placement_update_failed");
    return;
  }
  const { error } = await client.from(TABLE).upsert(row, { onConflict: "object_key,provider" });
  if (error) throw new Error("storage_placement_insert_failed");
}

/** Removes the bookkeeping of one copy. Never touches a stored file. */
export async function forgetPlacements(objectKey: string): Promise<void> {
  const client = await db();
  await client.from(TABLE).delete().eq("object_key", objectKey);
}

/**
 * Notes that the working copy of one file is gone. The reserve copy and its
 * record are deliberately left alone: the two areas are independent.
 */
export async function markPrimaryDeleted(objectKey: string): Promise<void> {
  try {
    const primary = storageFor("primary");
    if (!primary || !objectKey) return;
    const existing = await placementOf(objectKey, primary.id);
    if (!existing) return;
    const client = await db();
    await client
      .from(TABLE)
      .update({ status: "deleted", verified_at: null, last_error: null })
      .eq("id", existing.id as string);
  } catch {
    // Bookkeeping must never break a deletion.
  }
}


/**
 * Confirms the file really is in the working area and records it. Returns
 * false only when the object is genuinely not there.
 */
export async function recordPrimary(objectKey: string, known?: { checksum: string; sizeBytes: number }): Promise<boolean> {
  const primary = storageFor("primary");
  if (!primary || !objectKey) return false;
  const info = await primary.head(objectKey);
  if (!info) {
    await writePlacement(objectKey, primary.id, {
      role: "primary",
      status: "failed",
      lastError: "object_not_found",
    });
    return false;
  }
  // Persist the retry intent before primary registration can return success.
  // Digests use bounded range reads, including for large system videos.
  // A digest the caller computed from this very object a moment ago is not computed a second time.
  const systemDigest = isSystemBackupKey(objectKey) ? known ?? await primary.digest(objectKey) : null;
  if (systemDigest) {
    if (systemDigest.sizeBytes !== info.sizeBytes) throw new Error("system_primary_changed");
    await enqueueSystemBackup(objectKey, systemDigest.checksum, systemDigest.sizeBytes);
  }
  await writePlacement(objectKey, primary.id, {
    role: "primary",
    status: "present",
    sizeBytes: info.sizeBytes,
    contentType: info.contentType,
    verifiedAt: new Date().toISOString(),
    lastError: null,
    ...(systemDigest ? { checksum: systemDigest.checksum } : {}),
  });
  return true;
}

/** Highest number of automatic attempts before a copy waits for a human. */
export const BACKUP_MAX_ATTEMPTS = BACKUP_RETRY_LIMIT;

/** Recorded with every attempt so the running code version is provable. */
export const BACKUP_ENGINE = "system-backup-v1";

/**
 * Checks one stored copy, asking again (at most 3 checks, ~2.5 s total) when
 * the answer is not definitive. A genuine "not found" right after writing is
 * also re-asked once, since some areas report new objects a moment late.
 * Never rewrites the file.
 */
export async function verifyWithRetry(
  adapter: StorageAdapter,
  objectKey: string,
): Promise<StorageCheckResult> {
  const waits = [500, 2000];
  let result = await adapter.check(objectKey);
  for (const ms of waits) {
    if (result.state === "exists") return result;
    await new Promise((r) => setTimeout(r, ms));
    result = await adapter.check(objectKey);
  }
  return result;
}

/**
 * Copies one file from the working area to the reserve area and verifies it.
 * Safe to call again at any time: a verified matching copy is left alone.
 */
export async function backupToReserve(objectKey: string, options: { manual?: boolean } = {}): Promise<BackupResult> {
  const primary = storageFor("primary");
  const backup = storageFor("backup");
  if (!objectKey) return { ok: false, status: "failed", error: "no_key" };
  if (!primary) return { ok: false, status: "failed", error: "primary_not_configured" };
  if (!backup) return { ok: false, status: "failed", error: "backup_not_configured" };
  // Accounting documents may be very large: their copy advances in bounded steps on the same queue row.
  if (isSteppedBackupKey(objectKey)) return (await import("./stepped-backup.server")).backupStep(objectKey, options);
  if (isDurableBackupKey(objectKey)) {
    const client = await db();
    const token = crypto.randomUUID();
    const system = isSystemBackupKey(objectKey);
    const { data: claimed, error: claimError } = system
      ? await claimSystemBackup(objectKey, token, options.manual ?? false).then(row => ({ data: row ? [row] : [], error: null })).catch(() => ({ data: [], error: true }))
      : await client.rpc("claim_memory_book_backup", { _key: objectKey, _provider: backup.id, _token: token, _manual: options.manual ?? false });
    if (claimError) return { ok: false, status: "failed", error: "backup_claim_failed" };
    const existing = claimed?.[0] as Record<string, unknown> | undefined;
    if (!existing) {
      const current = await placementOf(objectKey, backup.id);
      return { ok: current?.status === "present", status: (current?.status as PlacementStatus) ?? "pending", skipped: true, error: current?.status === "present" ? undefined : "backup_busy_waiting_or_exhausted" };
    }
    const attempt = Number(existing.backup_retry_count);
    let stage = "claimed";
    let diagnostics: Record<string, unknown> = { ...(system ? existing.backup_diagnostics as Record<string, unknown> : {}), engine: system ? "system-backup-cas-v1" : BACKUP_ENGINE };
    const history = Array.isArray(existing.backup_history) ? existing.backup_history : [];
    const update = async (patch: Record<string, unknown>) => {
      const { data, error } = await client.from(TABLE).update({ ...patch, backup_lease_until: new Date(Date.now() + 15 * 60_000).toISOString() }).eq("id", existing.id).eq("backup_lease_token", token).select("id");
      if (error || !data?.length) throw new Error("backup_lease_lost");
    };
    const finish = async (patch: Record<string, unknown>) => {
      const { error, data } = await client.from(TABLE).update({ ...patch, backup_lease_token: null, backup_lease_until: null,
        backup_stage: stage, backup_diagnostics: diagnostics, backup_history: [...history, { at: new Date().toISOString(), attempt, stage, status: patch.status, error: patch.last_error ?? null, diagnostics }].slice(-20),
      }).eq("id", existing.id).eq("backup_lease_token", token).select("id");
      if (error || !data?.length) throw new Error("backup_lease_lost");
      await client.rpc("dispatch_memory_book_backups");
    };
    try {
      const { transferObject } = await import("./transfer.server");
      const result = await transferObject({ source: primary, destination: backup, sourceKey: objectKey, destinationKey: objectKey,
        ...(system && typeof existing.checksum === "string" ? { replaceVerifiedChecksum: existing.checksum } : {}),
        ...(system && typeof diagnostics["sourceChecksum"] === "string" ? { expectedSourceChecksum: diagnostics["sourceChecksum"] } : {}),
        state: existing?.transfer_state as import("./transfer.server").TransferState | null,
        save: state => update({ transfer_state: state }),
        progress: async (next, detail) => { stage = next; diagnostics = { ...diagnostics, ...detail, provider: backup.id, role: "backup", attempt }; await update({ backup_stage: stage, backup_diagnostics: diagnostics }); },
      });
      await writePlacement(objectKey, primary.id, { role: "primary", status: "present", checksum: result.checksum, sizeBytes: result.sizeBytes, verifiedAt: new Date().toISOString(), lastError: null });
      stage = "verified";
      await finish({ status: "present", checksum: result.checksum, size_bytes: result.sizeBytes, verified_at: new Date().toISOString(), last_backup_at: new Date().toISOString(), last_error: null, retry_after: null, transfer_state: null });
      return { ok: true, status: "present", skipped: existing?.status === "present", checksum: result.checksum, sizeBytes: result.sizeBytes };
    } catch (e) {
      const error = safeBackupError(e);
      await finish({ status: "failed", last_error: error, ...(system && error.includes("transfer_source_changed") ? { transfer_state: null } : {}), retry_after: attempt < BACKUP_MAX_ATTEMPTS ? new Date(Date.now() + backupRetryDelay(attempt)).toISOString() : null });
      return { ok: false, status: "failed", error };
    }
  }

  const source = await primary.head(objectKey);
  if (!source) {
    return { ok: false, status: "failed", error: "primary_object_missing" };
  }

  // Already there and the same size: nothing to copy, and nothing duplicated.
  // A copy that exists but was wrongly recorded as failed is simply
  // re-verified and marked present, without writing it again.
  const existing = await placementOf(objectKey, backup.id);
  if (existing) {
    const stored = await verifyWithRetry(backup, objectKey);
    if (stored.state === "exists" && stored.info.sizeBytes === source.sizeBytes) {
      if (existing.status !== "present") {
        await writePlacement(objectKey, backup.id, {
          role: "backup",
          status: "present",
          sizeBytes: stored.info.sizeBytes,
          contentType: stored.info.contentType ?? source.contentType,
          verifiedAt: new Date().toISOString(),
          lastError: null,
        });
      }
      return { ok: true, status: "present", skipped: true };
    }
  }

  const failed = async (error: string): Promise<BackupResult> => {
    await writePlacement(objectKey, backup.id, {
      role: "backup",
      status: "failed",
      lastBackupAt: new Date().toISOString(),
      lastError: error,
      bumpAttempts: true,
    });
    // The working copy is deliberately left exactly as it is.
    return { ok: false, status: "failed", error };
  };

  await writePlacement(objectKey, backup.id, {
    role: "backup",
    status: "copying",
    sizeBytes: source.sizeBytes,
    contentType: source.contentType,
    lastBackupAt: new Date().toISOString(),
    lastError: null,
  });

  try {
    const bytes = await primary.getBytes(objectKey);
    if (!bytes) return await failed("read_failed");

    const stored = await backup.put(
      objectKey,
      bytes as unknown as BodyInit,
      source.contentType || "application/octet-stream",
    );
    if (!stored) return await failed("write_failed");

    const verified = await verifyWithRetry(backup, objectKey);
    if (verified.state === "missing") return await failed("verify_missing");
    if (verified.state === "error") return await failed(`verify_error:${verified.detail}`);
    const check = verified.info;
    if (source.sizeBytes > 0 && check.sizeBytes !== source.sizeBytes) {
      return await failed("verify_size_mismatch");
    }

    await writePlacement(objectKey, backup.id, {
      role: "backup",
      status: "present",
      sizeBytes: check.sizeBytes,
      contentType: check.contentType ?? source.contentType,
      verifiedAt: new Date().toISOString(),
      lastBackupAt: new Date().toISOString(),
      lastError: null,
      bumpAttempts: true,
    });
    return { ok: true, status: "present" };
  } catch (err) {
    return await failed(err instanceof Error ? err.message.slice(0, 300) : "unexpected_error");
  }
}

/**
 * Records the working copy and starts the reserve copy. Used right after a
 * customer file has been stored: the customer's result never depends on it.
 */
export async function protectObject(objectKey: string): Promise<void> {
  try {
    const ok = await recordPrimary(objectKey);
    if (!ok) return;
    await backupToReserve(objectKey);
  } catch {
    // A bookkeeping or reserve problem must never reach the customer.
  }
}

/**
 * Picks up a bounded number of unfinished reserve copies and tries again.
 * Nothing loops by itself: this only does work when it is called.
 */
export async function retryPendingBackups(limit = 10): Promise<{ tried: number; done: number }> {
  const backup = storageFor("backup");
  if (!backup) return { tried: 0, done: 0 };
  const client = await db();
  const { data } = await client
    .from(TABLE)
    .select("object_key")
    .eq("provider", backup.id)
    .eq("role", "backup")
    .eq("backup_auto_retry", true)
    .in("status", ["pending", "copying", "failed"])
    .lt("backup_retry_count", BACKUP_MAX_ATTEMPTS)
    .or(`retry_after.is.null,retry_after.lte.${new Date().toISOString()}`)
    .or(`backup_lease_until.is.null,backup_lease_until.lte.${new Date().toISOString()}`)
    .order("updated_at", { ascending: true })
    .limit(Math.max(1, Math.min(100, limit)));

  const rows = (data ?? []) as Array<{ object_key: string }>;
  let done = 0;
  for (const row of rows) {
    const res = await backupToReserve(row.object_key);
    if (res.ok) done += 1;
  }
  await client.rpc("dispatch_memory_book_backups");
  return { tried: rows.length, done };
}

/**
 * Notes that the copy of one file in ONE area is gone. The copy in the other
 * area and its record are deliberately left alone: the areas are independent.
 */
export async function markProviderDeleted(
  objectKey: string,
  provider: StorageProviderId,
): Promise<void> {
  try {
    if (!objectKey) return;
    const existing = await placementOf(objectKey, provider);
    if (!existing) return;
    const client = await db();
    await client
      .from(TABLE)
      .update({ status: "deleted", verified_at: null, last_error: null })
      .eq("id", existing.id as string);
  } catch {
    // Bookkeeping must never break a deletion.
  }
}

/**
 * Brings ONE file back from the reserve area into the working area and checks
 * it arrived. The reserve copy is never removed by a restore.
 */
export async function restoreFromReserve(objectKey: string): Promise<BackupResult> {
  const primary = storageFor("primary");
  const backup = storageFor("backup");
  if (!objectKey) return { ok: false, status: "failed", error: "no_key" };
  if (!primary) return { ok: false, status: "failed", error: "primary_not_configured" };
  if (!backup) return { ok: false, status: "failed", error: "backup_not_configured" };
  if (isDurableBackupKey(objectKey)) {
    try {
      const { transferObject } = await import("./transfer.server");
      const placement = await placementOf(objectKey, primary.id);
      const reservePlacement = await placementOf(objectKey, backup.id);
      const expectedChecksum = placement?.checksum ?? reservePlacement?.checksum;
      const sourceDigest = await backup.digest(objectKey);
      if (expectedChecksum && sourceDigest.checksum !== expectedChecksum) throw new Error("restore_source_integrity_mismatch");
      const result = await transferObject({ source: backup, destination: primary, sourceKey: objectKey, destinationKey: objectKey, state: placement?.transfer_state as import("./transfer.server").TransferState | null,
        save: state => writePlacement(objectKey, primary.id, { role: "primary", status: "copying", transferState: state }),
      });
      await writePlacement(objectKey, primary.id, { role: "primary", status: "present", checksum: result.checksum, sizeBytes: result.sizeBytes, verifiedAt: new Date().toISOString(), lastError: null });
      return { ok: true, status: "present" };
    } catch (e) {
      const error = e instanceof Error ? e.message : "restore_failed";
      await writePlacement(objectKey, primary.id, { role: "primary", status: "failed", lastError: error });
      return { ok: false, status: "failed", error };
    }
  }

  const source = await backup.head(objectKey);
  if (!source) return { ok: false, status: "failed", error: "reserve_object_missing" };

  const already = await primary.head(objectKey);
  if (already && already.sizeBytes === source.sizeBytes) {
    await writePlacement(objectKey, primary.id, {
      role: "primary",
      status: "present",
      sizeBytes: already.sizeBytes,
      contentType: already.contentType,
      verifiedAt: new Date().toISOString(),
      lastError: null,
    });
    return { ok: true, status: "present", skipped: true };
  }

  const failed = async (error: string): Promise<BackupResult> => {
    await writePlacement(objectKey, primary.id, {
      role: "primary",
      status: "failed",
      lastError: error,
    });
    return { ok: false, status: "failed", error };
  };

  try {
    const bytes = await backup.getBytes(objectKey);
    if (!bytes) return await failed("reserve_read_failed");
    const stored = await primary.put(
      objectKey,
      bytes as unknown as BodyInit,
      source.contentType || "application/octet-stream",
    );
    if (!stored) return await failed("write_failed");
    const check = await primary.head(objectKey);
    if (!check) return await failed("verify_missing");
    if (source.sizeBytes > 0 && check.sizeBytes !== source.sizeBytes) {
      return await failed("verify_size_mismatch");
    }
    await writePlacement(objectKey, primary.id, {
      role: "primary",
      status: "present",
      sizeBytes: check.sizeBytes,
      contentType: check.contentType ?? source.contentType,
      verifiedAt: new Date().toISOString(),
      lastError: null,
    });
    return { ok: true, status: "present" };
  } catch (err) {
    return await failed(err instanceof Error ? err.message.slice(0, 300) : "unexpected_error");
  }
}
