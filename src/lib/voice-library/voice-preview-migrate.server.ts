// Server-only one-off: copies library voice previews into R2 system/voices/
// and switches a preview's reference only after its B2 reserve copy is
// verified with a matching SHA-256. Legacy originals are never deleted.
// Safe to run again: switched rows are skipped.

import { VOICE_PREVIEW_BUCKET } from "./types";

export const VOICE_PREVIEW_R2_BUCKET = "r2";

export interface VoicePreviewMigrationItem {
  id: string;
  from: string;
  key: string;
  bytes: number | null;
  result: "migrated" | "already" | "missing" | "failed";
  error?: string;
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as unknown as BufferSource);
  return "sha256:" + Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function migrateVoicePreviews(): Promise<VoicePreviewMigrationItem[]> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { storageFor } = await import("@/lib/storage/registry.server");
  const { recordPrimary, backupToReserve } = await import("@/lib/storage/backup.server");
  const primary = storageFor("primary");
  if (!primary || !storageFor("backup")) throw new Error("storage_not_configured");
  const db = supabaseAdmin as any;

  const { data: rows, error } = await db
    .from("voice_previews")
    .select("id, storage_bucket, storage_path, mime_type");
  if (error) throw new Error(error.message);

  const out: VoicePreviewMigrationItem[] = [];
  for (const row of rows ?? []) {
    const path = String(row.storage_path);
    const bucket = String(row.storage_bucket || VOICE_PREVIEW_BUCKET);
    const key = path.startsWith("system/voices/") ? path : `system/voices/${path}`;
    const item: VoicePreviewMigrationItem = { id: row.id, from: `${bucket}/${path}`, key, bytes: null, result: "failed" };
    if (bucket === VOICE_PREVIEW_R2_BUCKET) { item.result = "already"; out.push(item); continue; }
    try {
      const { data: file, error: dlErr } = await supabaseAdmin.storage.from(bucket).download(path);
      if (dlErr || !file) { item.result = "missing"; item.error = "legacy_read_failed"; out.push(item); continue; }
      const bytes = new Uint8Array(await file.arrayBuffer());
      item.bytes = bytes.byteLength;
      const hash = await sha256(bytes);
      const existing = await primary.head(key);
      if (!existing || existing.sizeBytes !== bytes.byteLength) {
        if (!(await primary.put(key, bytes as unknown as BodyInit, row.mime_type || "audio/mpeg"))) {
          item.error = "primary_write_failed"; out.push(item); continue;
        }
      }
      if (!(await recordPrimary(key))) { item.error = "primary_verify_failed"; out.push(item); continue; }
      const backup = await backupToReserve(key);
      if (!backup.ok) { item.error = `backup_failed:${backup.error ?? ""}`; out.push(item); continue; }
      const { data: placements } = await db
        .from("storage_placements")
        .select("role, status, checksum")
        .eq("object_key", key);
      const b2 = (placements ?? []).find((p: any) => p.role === "backup" && p.status === "present");
      const r2 = (placements ?? []).find((p: any) => p.role === "primary" && p.status === "present");
      if (!r2 || !b2 || b2.checksum !== hash || (r2.checksum && r2.checksum !== hash)) {
        item.error = "checksum_not_verified"; out.push(item); continue;
      }
      const { error: upErr } = await db
        .from("voice_previews")
        .update({ storage_bucket: VOICE_PREVIEW_R2_BUCKET, storage_path: key })
        .eq("id", row.id)
        .eq("storage_bucket", bucket);
      if (upErr) { item.error = "reference_update_failed"; out.push(item); continue; }
      item.result = "migrated";
    } catch (err) {
      item.error = err instanceof Error ? err.message.slice(0, 200) : "unexpected_error";
    }
    out.push(item);
  }
  return out;
}
