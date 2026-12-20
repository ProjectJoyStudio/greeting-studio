// Server-only: the reserve copy of one large file in bounded steps (Order 35.4.2).
//
// Used only for accounting documents (system/accounting/documents/...). Every other key keeps the copy path
// it had. It works on the same row of the existing backup queue (storage_placements), with the same lease
// columns, the same saved transfer state and the same wake-up call, so the existing queue continues an
// unfinished copy by itself; nothing new is scheduled here.
//
// One call does a bounded amount of work under a lease and then lets go:
//   copy    parts of at most 32 MB, each saved as soon as the reserve accepted it
//   verify  SHA-256 of the whole reserve object, in sections, with saved progress bound to that object
// The copy is "present" only when the reserve object has the expected size and the expected SHA-256 of the
// whole file. An existing reserve object is never overwritten: it is only verified.
import { BACKUP_RETRY_LIMIT, backupRetryDelay, safeBackupError } from "./backup-policy";
import type { BackupResult } from "./backup.server";
import { checkWithRetry } from "./check-retry.server";
import { storageFor } from "./registry.server";
import { digestSections, isDigestCheckpoint, type DigestCheckpoint } from "./resumable-sha256";
import type { TransferState } from "./transfer.server";

export const isSteppedBackupKey = (key: string): boolean =>
  /^system\/accounting\/documents\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/original\.[a-z]{3,4}$/.test(key);

const TABLE = "storage_placements";
const ENGINE = "stepped-backup-v1";
const MB = 1024 * 1024;
/** How long one call works before it lets go. */
const STEP_MS = 15_000;
/** How much of the reserve object one call verifies at most. */
const VERIFY_STEP_BYTES = 256 * MB;
/** The largest part held in memory; with 9,999 parts that bounds a file at about 312 GB. */
const PART_MAX = 32 * MB;

interface SteppedState extends TransferState {
  phase?: "copy" | "verify";
  verify?: { etag: string | null; checkpoint: DigestCheckpoint | null };
}
type Row = Record<string, any>;

async function db() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as { from: (table: string) => any; rpc: (name: string, args?: Record<string, unknown>) => Promise<any> };
}
const lease = () => new Date(Date.now() + 15 * 60_000).toISOString();

/**
 * Records which working-copy object the server's own whole-file check was made on. A later copy step uses
 * the file only while it is still that object, so the working copy is not read a second time to prove it.
 */
export async function noteVerifiedSource(objectKey: string, etag: string | null | undefined): Promise<void> {
  const backup = storageFor("backup");
  if (!etag || !backup || !isSteppedBackupKey(objectKey)) return;
  const client = await db();
  const { data: row } = await client.from(TABLE).select("id, status, backup_diagnostics, backup_lease_until").eq("object_key", objectKey).eq("provider", backup.id).maybeSingle();
  if (!row || row.status === "present" || row.status === "deleting" || row.status === "deleted") return;
  if (row.backup_lease_until && Date.parse(row.backup_lease_until) > Date.now()) return;
  const diagnostics = row.backup_diagnostics && typeof row.backup_diagnostics === "object" ? row.backup_diagnostics : {};
  if (diagnostics.sourceEtag === etag) return;
  await client.from(TABLE).update({ backup_diagnostics: { ...diagnostics, sourceEtag: etag } }).eq("id", row.id);
}

/** One bounded step of the reserve copy of one accounting document. `more` = unfinished, to be continued. */
export async function backupStep(objectKey: string, options: { manual?: boolean } = {}): Promise<BackupResult> {
  const primary = storageFor("primary");
  const backup = storageFor("backup");
  if (!isSteppedBackupKey(objectKey)) return { ok: false, status: "failed", error: "no_key" };
  if (!primary) return { ok: false, status: "failed", error: "primary_not_configured" };
  if (!backup) return { ok: false, status: "failed", error: "backup_not_configured" };
  const client = await db();
  const manual = options.manual ?? false;
  const { data: row, error: readError } = await client.from(TABLE).select("*").eq("object_key", objectKey).eq("provider", backup.id).maybeSingle();
  if (readError) return { ok: false, status: "failed", error: "backup_claim_failed" };
  if (!row || row.role !== "backup" || row.status === "deleting" || row.status === "deleted") {
    return { ok: false, status: (row?.status as BackupResult["status"]) ?? "pending", skipped: true, error: "backup_not_queued" };
  }
  const diagnostics: Row = row.backup_diagnostics && typeof row.backup_diagnostics === "object" ? { ...row.backup_diagnostics } : {};
  const expected: unknown = diagnostics["sourceChecksum"];
  if (row.status === "present" && row.verified_at && row.checksum === expected) return { ok: true, status: "present", skipped: true };
  const now = Date.now();
  const busy: BackupResult = { ok: false, status: row.status, skipped: true, error: "backup_busy_waiting_or_exhausted" };
  if (row.backup_lease_until && Date.parse(row.backup_lease_until) > now) return { ...busy, more: row.status === "copying" };
  const saved = row.transfer_state as SteppedState | null;
  // A step that ended cleanly and left progress is continued; it is not a new attempt.
  const progressing = row.status === "copying" && saved !== null && !row.backup_lease_token
    && typeof row.backup_stage === "string" && row.backup_stage.startsWith("step_");
  if (!manual && !progressing && (row.status === "present" || Number(row.backup_retry_count) >= BACKUP_RETRY_LIMIT
    || (row.retry_after && Date.parse(row.retry_after) > now))) return busy;

  const token = crypto.randomUUID();
  const attempt = progressing ? Number(row.backup_retry_count) : manual ? 1 : Number(row.backup_retry_count) + 1;
  let claim = client.from(TABLE).update({
    status: "copying", backup_auto_retry: true, backup_lease_token: token, backup_lease_until: lease(), retry_after: null,
    attempts: progressing ? Number(row.attempts) : Number(row.attempts) + 1, backup_retry_count: attempt,
    ...(progressing ? {} : { backup_stage: "step_claimed" }),
  }).eq("id", row.id).eq("status", row.status).eq("backup_retry_count", row.backup_retry_count);
  if (row.updated_at) claim = claim.eq("updated_at", row.updated_at);
  claim = row.backup_lease_token ? claim.eq("backup_lease_token", row.backup_lease_token) : claim.is("backup_lease_token", null);
  const { data: claimed, error: claimError } = await claim.or(`backup_lease_until.is.null,backup_lease_until.lte.${new Date(now).toISOString()}`).select("id");
  // Another worker took it first: exactly one works on a copy at a time.
  if (claimError || !claimed?.length) return { ...busy, more: row.status === "copying" };

  const history = Array.isArray(row.backup_history) ? row.backup_history : [];
  let stage = "step_claimed";
  let progress: Row = { ...diagnostics, engine: ENGINE, provider: backup.id, role: "backup", attempt };
  const save = async (patch: Row) => {
    const { data, error } = await client.from(TABLE).update({ ...patch, backup_lease_until: lease() }).eq("id", row.id).eq("backup_lease_token", token).select("id");
    if (error || !data?.length) throw new Error("backup_lease_lost");
  };
  const release = async (patch: Row) => {
    const { data, error } = await client.from(TABLE).update({ ...patch, backup_lease_token: null, backup_lease_until: null })
      .eq("id", row.id).eq("backup_lease_token", token).select("id");
    if (error || !data?.length) throw new Error("backup_lease_lost");
    try { await client.rpc("dispatch_memory_book_backups"); } catch { /* the queue's own timer still continues it */ }
  };
  const pause = async (): Promise<BackupResult> => {
    await release({ backup_stage: stage, backup_diagnostics: progress });
    return { ok: false, status: "copying", more: true };
  };

  let keepState = true;
  try {
    if (typeof expected !== "string" || !/^sha256:[0-9a-f]{64}$/.test(expected)) throw new Error("backup_expected_checksum_missing");
    const source = await checkWithRetry(primary, objectKey);
    if (source.state === "error") throw new Error(`transfer_source_check:${source.detail}`);
    if (source.state === "missing" || source.info.sizeBytes <= 0) throw new Error("transfer_source_missing");
    const sourceEtag: unknown = diagnostics["sourceEtag"];
    // Without the identity of the object the server checked, the working copy must be checked again first.
    if (typeof sourceEtag !== "string" || sourceEtag.length === 0) throw new Error("backup_source_identity_unknown");
    const size = source.info.sizeBytes;
    if (source.info.etag !== sourceEtag || (typeof row.size_bytes === "number" && row.size_bytes > 0 && row.size_bytes !== size)) {
      keepState = false;
      throw new Error("transfer_source_changed");
    }
    const partSize = Math.max(8 * MB, Math.ceil(size / 9999));
    if (partSize > PART_MAX) throw new Error("transfer_external_worker_required");
    const partCount = Math.ceil(size / partSize);
    const deadline = Date.now() + STEP_MS;

    let state: SteppedState | null = saved;
    // Progress that belongs to another object proves nothing about this one.
    if (state && (state.sourceKey !== objectKey || state.destinationKey !== objectKey || state.sourceSize !== size || state.sourceEtag !== sourceEtag)) state = null;
    if (!state) {
      const destination = await checkWithRetry(backup, objectKey);
      if (destination.state === "error") throw new Error(`transfer_destination_check:${destination.detail}`);
      const base = { sourceKey: objectKey, destinationKey: objectKey, sourceSize: size, sourceEtag, sourceChecksum: expected, parts: [] };
      state = destination.state === "exists"
        // The reserve already holds an object under this name: it is only verified, never written over.
        ? { ...base, uploadId: "", phase: "verify", verify: { etag: destination.info.etag ?? null, checkpoint: null } }
        : { ...base, uploadId: await backup.beginMultipart(objectKey, source.info.contentType || "application/octet-stream"), phase: "copy" };
      stage = state.phase === "verify" ? "step_verify" : "step_copy";
      progress = { ...progress, copiedBytes: state.phase === "verify" ? size : 0, verifiedBytes: 0 };
      await save({ transfer_state: state, backup_stage: stage, backup_diagnostics: progress });
    }

    if ((state.phase ?? "copy") === "copy") {
      stage = "step_copy";
      while (state.parts.length < partCount) {
        const number: number = state.parts.length + 1;
        const offset = (number - 1) * partSize;
        const bytes = await primary.readRange(objectKey, offset, Math.min(size - 1, offset + partSize - 1));
        let etag: string;
        try { etag = await backup.writePart(objectKey, state.uploadId, number, bytes); } catch (error) {
          if (error instanceof Error && error.message === "multipart_part_http_404") {
            // The reserve dropped the unfinished upload: only its saved progress is void.
            keepState = false;
            throw new Error("multipart_expired_restart");
          }
          throw error;
        }
        state = { ...state, parts: [...state.parts, { number, etag }] };
        progress = { ...progress, copiedBytes: Math.min(size, number * partSize), verifiedBytes: 0 };
        await save({ transfer_state: state, backup_stage: stage, backup_diagnostics: progress });
        if (Date.now() >= deadline && state.parts.length < partCount) return await pause();
      }
      const after = await primary.head(objectKey);
      if (!after || after.etag !== sourceEtag || after.sizeBytes !== size) { keepState = false; throw new Error("transfer_source_changed"); }
      const before = await checkWithRetry(backup, objectKey);
      if (before.state === "error") throw new Error(`transfer_destination_check:${before.detail}`);
      // An object that appeared meanwhile is verified like any other; nothing is written over it.
      if (before.state === "missing") await backup.completeMultipart(objectKey, state.uploadId, state.parts);
      const made = await checkWithRetry(backup, objectKey);
      if (made.state !== "exists") throw new Error(made.state === "error" ? `transfer_verify:${made.detail}` : "transfer_verify_missing");
      state = { ...state, phase: "verify", verify: { etag: made.info.etag ?? null, checkpoint: null } };
      stage = "step_verify";
      progress = { ...progress, copiedBytes: size, verifiedBytes: 0 };
      await save({ transfer_state: state, backup_stage: stage, backup_diagnostics: progress });
      if (Date.now() >= deadline) return await pause();
    }

    stage = "step_verify";
    const stored = await checkWithRetry(backup, objectKey);
    if (stored.state !== "exists") throw new Error(stored.state === "error" ? `transfer_verify:${stored.detail}` : "transfer_verify_missing");
    const own = state.uploadId !== "";
    if (stored.info.sizeBytes !== size) { keepState = false; throw new Error(own ? "transfer_integrity_mismatch" : "transfer_existing_integrity_mismatch"); }
    const storedEtag = stored.info.etag ?? null;
    let verify = state.verify ?? { etag: storedEtag, checkpoint: null };
    // The reserve object is not the one the saved progress was made on: that progress is rejected.
    if (verify.etag !== storedEtag || (verify.checkpoint !== null && !isDigestCheckpoint(verify.checkpoint, size))) verify = { etag: storedEtag, checkpoint: null };
    const outcome = await digestSections({
      read: (start, end) => backup.readRange(objectKey, start, end), size, from: verify.checkpoint, deadline, maxBytes: VERIFY_STEP_BYTES,
      save: async (checkpoint) => {
        state = { ...(state as SteppedState), verify: { etag: storedEtag, checkpoint } };
        progress = { ...progress, copiedBytes: size, verifiedBytes: checkpoint.offset };
        await save({ transfer_state: state, backup_stage: stage, backup_diagnostics: progress });
      },
    });
    if (!outcome.done) return await pause();
    const again = await backup.head(objectKey);
    if (!again || (again.etag ?? null) !== storedEtag || again.sizeBytes !== size) { keepState = false; throw new Error("storage_changed_during_digest"); }
    if (`sha256:${outcome.checksum}` !== expected) { keepState = false; throw new Error(own ? "transfer_integrity_mismatch" : "transfer_existing_integrity_mismatch"); }

    stage = "verified";
    progress = { ...progress, copiedBytes: size, verifiedBytes: size };
    const at = new Date().toISOString();
    await release({
      status: "present", checksum: expected, size_bytes: size, verified_at: at, last_backup_at: at, last_error: null, retry_after: null,
      transfer_state: null, backup_stage: stage, backup_diagnostics: progress,
      backup_history: [...history, { at, attempt, stage, status: "present", error: null, engine: ENGINE }].slice(-20),
    });
    return { ok: true, status: "present", checksum: expected, sizeBytes: size };
  } catch (e) {
    const error = safeBackupError(e);
    const at = new Date().toISOString();
    try {
      await release({
        status: "failed", last_error: error, backup_stage: stage, backup_diagnostics: progress, ...(keepState ? {} : { transfer_state: null }),
        retry_after: attempt < BACKUP_RETRY_LIMIT ? new Date(Date.now() + backupRetryDelay(attempt)).toISOString() : null,
        backup_history: [...history, { at, attempt, stage, status: "failed", error, engine: ENGINE }].slice(-20),
      });
    } catch { /* the lease was lost: the worker that holds it now records its own outcome */ }
    return { ok: false, status: "failed", error };
  }
}
