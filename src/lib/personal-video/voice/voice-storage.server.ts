// Server-only: R2 (primary) + automatic B2 (backup) storage of personal voice
// files under users/{userId}/voices/{voiceId}/. Also the one-off copy of the
// existing legacy files: a reference switches only after its B2 copy is
// verified with the same SHA-256. Legacy originals are never deleted.
import { storageFor } from "@/lib/storage/registry.server";
import { recordPrimary, backupToReserve, writePlacement } from "@/lib/storage/backup.server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LEGACY_BUCKET = "voice-samples";

export function personalVoiceKey(userId: string, voiceId: string, name: string): string {
  if (!UUID.test(userId) || !UUID.test(voiceId)) throw new Error("invalid_storage_owner");
  const safe = name.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 100) || "file";
  return `users/${userId}/voices/${voiceId}/${safe}`;
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", bytes as unknown as BufferSource);
  return "sha256:" + Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Writes and verifies one R2 file, then queues its B2 copy. */
export async function storeVerifiedR2(key: string, bytes: Uint8Array, contentType: string): Promise<string> {
  const primary = storageFor("primary");
  if (!primary) throw new Error("r2_not_configured");
  const hash = await sha256(bytes);
  const existing = await primary.head(key);
  if (!existing || existing.sizeBytes !== bytes.byteLength) {
    if (!(await primary.put(key, bytes as unknown as BodyInit, contentType))) throw new Error("r2_write_failed");
  }
  if (!(await recordPrimary(key))) throw new Error("r2_record_failed");
  const stored = await primary.digest(key);
  if (stored.checksum !== hash || stored.sizeBytes !== bytes.byteLength) throw new Error("r2_write_unverified");
  await writePlacement(key, primary.id, { role: "primary", status: "present", checksum: hash });
  try { await backupToReserve(key); } catch { /* recorded and retried by the backup scheduler */ }
  return hash;
}

export interface VoiceFileMigration { voiceId: string; kind: string; from: string; key: string; result: "migrated" | "already" | "missing" | "failed"; error?: string }

/** One-off: copies every legacy personal voice file to R2 with a verified B2 copy. Safe to rerun. */
export async function migratePersonalVoiceFiles(): Promise<VoiceFileMigration[]> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db = supabaseAdmin as any;
  if (!storageFor("primary") || !storageFor("backup")) throw new Error("storage_not_configured");
  const { data: rows, error } = await db.from("pvg_personal_voices").select("id, user_id, preview_bucket, preview_path, preview_mime, samples");
  if (error) throw new Error(error.message);
  const out: VoiceFileMigration[] = [];

  const move = async (userId: string, voiceId: string, kind: string, bucket: string | null | undefined, path: string | null | undefined, mime: string): Promise<string | null> => {
    if (!path) return null;
    const b = bucket || LEGACY_BUCKET;
    const name = path.split("/").pop()!.replace(`${voiceId}-`, "");
    const key = b === "r2" ? path : personalVoiceKey(userId, voiceId, name);
    const item: VoiceFileMigration = { voiceId, kind, from: `${b}/${path}`, key, result: "failed" };
    out.push(item);
    if (b === "r2") { item.result = "already"; return null; }
    try {
      const { data: file, error: dlErr } = await supabaseAdmin.storage.from(b).download(path);
      if (dlErr || !file) { item.result = "missing"; item.error = "legacy_read_failed"; return null; }
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (bytes.byteLength === 0) { item.result = "missing"; item.error = "legacy_empty"; return null; }
      const hash = await storeVerifiedR2(key, bytes, mime);
      // storeVerifiedR2 already ran the automatic backup; only its verified result counts.
      const { data: pl } = await db.from("storage_placements").select("role, status, checksum").eq("object_key", key);
      const r2 = (pl ?? []).find((p: any) => p.role === "primary" && p.status === "present");
      const b2 = (pl ?? []).find((p: any) => p.role === "backup" && p.status === "present");
      if (!r2 || !b2 || r2.checksum !== hash || b2.checksum !== hash) { item.error = "checksum_not_verified"; return null; }
      item.result = "migrated";
      return key;
    } catch (e) {
      item.error = e instanceof Error ? e.message.slice(0, 200) : "unexpected_error";
      return null;
    }
  };

  for (const row of rows ?? []) {
    const patch: Record<string, unknown> = {};
    const preview = await move(row.user_id, row.id, "preview", row.preview_bucket, row.preview_path, row.preview_mime || "audio/mpeg");
    if (preview) { patch.preview_bucket = "r2"; patch.preview_path = preview; }
    const samples = Array.isArray(row.samples) ? row.samples : [];
    let samplesChanged = false;
    const next = [];
    for (const [i, s] of samples.entries()) {
      const copy = { ...s };
      const orig = await move(row.user_id, row.id, `sample${i + 1}`, s.bucket, s.path, s.mime || "audio/webm");
      if (orig) { copy.bucket = "r2"; copy.path = orig; samplesChanged = true; }
      const rend = await move(row.user_id, row.id, `rendition${i + 1}`, s.renditionBucket || s.bucket, s.renditionPath, s.renditionMime || "audio/wav");
      if (rend) { copy.renditionBucket = "r2"; copy.renditionPath = rend; samplesChanged = true; }
      next.push(copy);
    }
    if (samplesChanged) patch.samples = next;
    if (Object.keys(patch).length === 0) continue;
    // Only the verified references change.
    const { error: upErr } = await db.from("pvg_personal_voices").update(patch).eq("id", row.id);
    if (upErr) for (const it of out.filter((o) => o.voiceId === row.id && o.result === "migrated")) { it.result = "failed"; it.error = "reference_update_failed"; }
  }
  return out;
}
