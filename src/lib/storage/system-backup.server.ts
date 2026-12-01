// System files reuse storage_placements and its existing wake/drain scheduler.
// The customer RPC deliberately remains unchanged; system leases use a single
// conditional UPDATE, protected by the same unique key/provider constraint.
import { BACKUP_RETRY_LIMIT } from "./backup-policy";

export function isSystemBackupKey(key: string): boolean {
  return /^system\/[a-z0-9-]+\/[^/].*/.test(key)
    && !key.includes("..") && !key.includes("%") && !key.includes("\\")
    && !key.split("/").some(part => !part) && key.length <= 600;
}

/** An earlier system revision must not appear verified for a newer R2 file. */
export function systemChecksumsMatch(primary: unknown, backup: unknown): boolean {
  return typeof primary === "string" && /^sha256:[0-9a-f]{64}$/.test(primary) && primary === backup;
}

type Row = Record<string, any>;
async function db() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as any;
}
function fence(query: any, row: Row) {
  query = query.eq("id", row.id).eq("status", row.status).eq("backup_retry_count", row.backup_retry_count);
  if (row.updated_at) query = query.eq("updated_at", row.updated_at);
  return row.backup_lease_token ? query.eq("backup_lease_token", row.backup_lease_token) : query.is("backup_lease_token", null);
}

/** Persist before returning upload confirmation; never reset a matching job. */
export async function enqueueSystemBackup(key: string, checksum: string, size: number, testClient?: any): Promise<void> {
  if (!isSystemBackupKey(key)) throw new Error("invalid_system_backup_key");
  const client = testClient ?? await db();
  const { error } = await client.from("storage_placements").upsert({ object_key: key, provider: "b2", role: "backup", status: "pending", backup_auto_retry: true,
    backup_diagnostics: { sourceChecksum: checksum }, size_bytes: size,
  }, { onConflict: "object_key,provider", ignoreDuplicates: true });
  if (error) throw new Error("system_backup_enqueue_failed");
  const { data: row, error: readError } = await client.from("storage_placements").select("*").eq("object_key", key).eq("provider", "b2").single();
  if (readError || !row) throw new Error("system_backup_read_failed");
  const expected = row.backup_diagnostics?.sourceChecksum ?? row.checksum;
  if (expected === checksum) return;
  if (["deleted", "deleting"].includes(row.status)) throw new Error("system_backup_retired");
  if (row.backup_lease_until && Date.parse(row.backup_lease_until) > Date.now()) throw new Error("system_backup_busy");
  const { data: changed, error: updateError } = await fence(client.from("storage_placements").update({ status: "pending", backup_auto_retry: true,
    backup_retry_count: 0, retry_after: null, transfer_state: null, last_error: null, backup_lease_token: null, backup_lease_until: null,
    backup_diagnostics: { sourceChecksum: checksum },
  }), row).select("id");
  if (updateError || !changed?.length) throw new Error("system_backup_enqueue_conflict");
}

export async function claimSystemBackup(key: string, token: string, manual: boolean, testClient?: any): Promise<Row | null> {
  if (!isSystemBackupKey(key)) throw new Error("invalid_system_backup_key");
  const client = testClient ?? await db();
  const { data: row, error } = await client.from("storage_placements").select("*").eq("object_key", key).eq("provider", "b2").maybeSingle();
  if (error) throw new Error("system_backup_read_failed");
  if (!row || row.role !== "backup" || ["deleted", "deleting"].includes(row.status)) return null;
  const now = Date.now();
  if (row.backup_lease_until && Date.parse(row.backup_lease_until) > now) return null;
  if (!manual && (row.status === "present" || row.backup_retry_count >= BACKUP_RETRY_LIMIT || (row.retry_after && Date.parse(row.retry_after) > now))) return null;
  const { data, error: claimError } = await fence(client.from("storage_placements").update({ status: "copying", backup_auto_retry: true,
    backup_lease_token: token, backup_lease_until: new Date(now + 15 * 60_000).toISOString(),
    attempts: Number(row.attempts) + 1, backup_retry_count: manual ? 1 : Number(row.backup_retry_count) + 1,
    backup_stage: "claimed", retry_after: null,
  }), row).or(`backup_lease_until.is.null,backup_lease_until.lte.${new Date(now).toISOString()}`).select("*");
  if (claimError) throw new Error("system_backup_claim_failed");
  return data?.[0] ?? null;
}