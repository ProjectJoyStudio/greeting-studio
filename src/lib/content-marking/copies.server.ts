// The ledger of marked copies (order 30.1). Every object the marking system writes is recorded
// here BEFORE it is written, together with the original file it is made from, its owner and its
// project. Three things rest on it:
//   * the unified file search lists marked copies (storage_file_refs reads this table);
//   * every product cleanup plans the marked copies of the files it removes, so a copy shares the
//     retention, deletion and recovery of its original and none is left behind in R2 or B2;
//   * a verified copy is used again when the same file must be marked for the same requirements.
// Service rights only. Whether a copy is still in storage is storage's answer (storage_placements),
// never a flag kept here.
import { disclosureFor, type MarkingResults } from "./model";
import type { MarkedCopy, MarkingRecordRow } from "./records.server";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;
async function service(): Promise<Loose> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

export interface CopySource {
  bucket: string;
  path: string;
  // "sha256:<hex>" of the original as it is stored now.
  sha256: string | null;
}

// What a copy was marked for. Two records with the same value need the same file.
export const requirementOf = (record: Pick<MarkingRecordRow, "ruleVersion" | "visible" | "watermark" | "credentials" | "origin" | "uncertain">): string =>
  [record.ruleVersion, record.visible, record.watermark, record.credentials, disclosureFor(record)].join("|").slice(0, 200);

// Records the intent to write one new object. Throws when it cannot be recorded: then nothing is written.
export async function noteCopyIntent(record: MarkingRecordRow, source: CopySource, target: { bucket: string; path: string }): Promise<void> {
  const db = await service();
  const { error } = await db.from("content_marked_copies").insert({
    record_id: record.id, provenance_id: record.provenanceId, product: record.product,
    user_id: record.userId, project_id: record.projectId, order_id: record.orderId,
    source_bucket: source.bucket, source_path: source.path, source_sha256: source.sha256,
    requirement: requirementOf(record), bucket: target.bucket, path: target.path,
  });
  if (error) {
    console.error("Content marking: a marked copy could not be registered.", error);
    throw new Error("marked_copy_not_registered");
  }
}

// The object is in storage with this checksum and size, and these channel results were verified on it.
export async function activateCopy(copy: MarkedCopy, results: MarkingResults): Promise<void> {
  const db = await service();
  const now = new Date().toISOString();
  const { data, error } = await db.from("content_marked_copies")
    .update({ state: "active", sha256: copy.sha256, size: copy.size, results, activated_at: now, updated_at: now })
    .eq("bucket", copy.bucket).eq("path", copy.path).select("id");
  if (error || !data?.length) {
    console.error("Content marking: a marked copy could not be confirmed in the ledger.", error);
    throw new Error("marked_copy_not_registered");
  }
}

// An intermediate object that was removed again. Called only after storage confirmed the removal.
export async function discardCopy(bucket: string, path: string): Promise<void> {
  const db = await service();
  await db.from("content_marked_copies").update({ state: "discarded", updated_at: new Date().toISOString() })
    .eq("bucket", bucket).eq("path", path).eq("state", "writing");
}

// A verified copy of exactly this original (same place, same checksum) for the same requirements,
// which storage still records as present.
export async function findReusableCopy(source: CopySource, requirement: string): Promise<{ copy: MarkedCopy; results: MarkingResults } | null> {
  if (!source.sha256) return null;
  const db = await service();
  const { data, error } = await db.from("content_marked_copies").select("bucket, path, sha256, size, results")
    .eq("source_bucket", source.bucket).eq("source_path", source.path).eq("source_sha256", source.sha256)
    .eq("requirement", requirement).eq("state", "active").order("activated_at", { ascending: false }).limit(5);
  if (error) throw new Error("marked_copies_unavailable");
  for (const row of (data ?? []) as Array<{ bucket: string; path: string; sha256: string | null; size: number | null; results: MarkingResults | null }>) {
    if (!row.sha256 || !row.size || !row.results || Object.keys(row.results).length === 0) continue;
    const placed = await db.from("storage_placements").select("status, checksum").eq("object_key", row.path).eq("provider", "r2").maybeSingle();
    if (placed.error || placed.data?.status !== "present" || placed.data?.checksum !== row.sha256) continue;
    return { copy: { bucket: row.bucket, path: row.path, sha256: row.sha256, size: Number(row.size) }, results: row.results };
  }
  return null;
}

// The marked copies made from any of these files, for the product cleanups. Throws when the
// ledger cannot be read: a cleanup must not finish while its inventory is unknown.
export async function markedCopiesOf(files: ReadonlyArray<{ bucket: string; key: string }>): Promise<Array<{ bucket: string; key: string }>> {
  if (files.length === 0) return [];
  const db = await service();
  const wanted = new Set(files.map((f) => `${f.bucket}\n${f.key}`));
  const paths = [...new Set(files.map((f) => f.key))];
  const out: Array<{ bucket: string; key: string }> = [];
  for (let i = 0; i < paths.length; i += 100) {
    const { data, error } = await db.from("content_marked_copies").select("source_bucket, source_path, bucket, path")
      .in("source_path", paths.slice(i, i + 100)).in("state", ["writing", "active"]);
    if (error) throw new Error("marked_copies_unavailable");
    for (const row of (data ?? []) as Array<{ source_bucket: string; source_path: string; bucket: string; path: string }>) {
      if (wanted.has(`${row.source_bucket}\n${row.source_path}`)) out.push({ bucket: row.bucket, key: row.path });
    }
  }
  return out;
}
