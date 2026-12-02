// Read-only physical inventory of one Create Card's files (never trusts rows alone).
// R2 files: live HEAD in R2 and B2 plus recorded SHA-256; legacy: Cloud storage exists.
import { cardStorageVerdict, type CopyState, type FileInventory } from "@/lib/admin/card-storage";

type Loose = { from: (t: string) => any };

async function headProvider(id: "r2" | "b2", key: string): Promise<CopyState> {
  const { providerById } = await import("@/lib/storage/registry.server");
  const p = providerById(id);
  if (!p?.isReady()) return "unknown";
  try {
    const r = await p.check(key);
    return r.state === "exists" ? "present" : r.state === "missing" ? "missing" : "unknown";
  } catch {
    return "unknown";
  }
}

export async function inspectFile(bucket: string | null, key: string | null): Promise<FileInventory | null> {
  if (!key) return null;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const b = bucket || "user-greeting-cards";
  if (b !== "r2") {
    let legacy: CopyState = "unknown";
    try {
      const r = await supabaseAdmin.storage.from(b).exists(key);
      const status = (r.error as { status?: number } | null)?.status;
      legacy = r.data === true ? "present" : status === 404 || status === 400 ? "missing" : "unknown";
    } catch { /* unknown */ }
    return { location: "legacy", key, r2: "n/a", b2: "n/a", legacy, r2Sha: null, b2Sha: null, backupStatus: null, sizeBytes: null };
  }
  const [r2, b2, placements] = await Promise.all([
    headProvider("r2", key),
    headProvider("b2", key),
    (supabaseAdmin as unknown as Loose).from("storage_placements").select("provider, status, checksum, size_bytes").eq("object_key", key),
  ]);
  const rows = (placements.data ?? []) as Array<{ provider: string; status: string; checksum: string | null; size_bytes: number | null }>;
  const pr = rows.find((r) => r.provider === "r2");
  const pb = rows.find((r) => r.provider === "b2");
  return { location: "r2", key, r2, b2, legacy: "n/a", r2Sha: pr?.checksum ?? null, b2Sha: pb?.checksum ?? null, backupStatus: pb?.status ?? null, sizeBytes: pr?.size_bytes ?? pb?.size_bytes ?? null };
}

export async function inspectCard(row: { storage_bucket: string | null; storage_path: string | null; final_storage_bucket: string | null; final_storage_path: string | null }) {
  const [original, final] = await Promise.all([inspectFile(row.storage_bucket, row.storage_path), inspectFile(row.final_storage_bucket, row.final_storage_path)]);
  return { original, final, verdict: cardStorageVerdict(original, final) };
}

/** Before recovery: put a missing copy back from the valid one (B2→R2 restore, R2→B2 backup). */
export async function repairCopies(f: FileInventory | null): Promise<string | null> {
  if (!f || f.location !== "r2") return null;
  const b = await import("@/lib/storage/backup.server");
  if (f.r2 === "missing" && f.b2 === "present") {
    const r = await b.restoreFromReserve(f.key);
    return r.ok ? "restored_r2_from_b2" : `restore_failed:${r.error ?? r.status}`;
  }
  if (f.r2 === "present" && f.b2 === "missing") {
    const r = await b.backupToReserve(f.key);
    return r.ok ? "b2_backup_repaired" : `b2_backup_queued:${r.error ?? r.status}`;
  }
  return null;
}
