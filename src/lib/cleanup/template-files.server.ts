// Template-specific facts for the existing verified engine; no deletion here.
import type { RightsFacts } from "./rights";

type Db = { from: (table: string) => any };
export async function templateCleanupEnabled(db: Db): Promise<boolean> {
  try {
    const { data, error } = await db.from("catalog_template_cleanup_config").select("cleanup_enabled").eq("id", true).maybeSingle();
    return !error && data?.cleanup_enabled === true;
  } catch { return false; }
}

export async function templateFileReferences(db: Db, bucket: string, key: string): Promise<number> {
  // Head/count queries cover all matching records, not a capped page. Draft
  // and hidden templates remain owners; only explicitly deleted ones retire.
  const count = { count: "exact", head: true };
  const queries = [
    db.from("catalog_editable_templates").select("id", count).is("deleted_at", null).eq("image_path", key),
    db.from("catalog_editable_templates").select("id", count).is("deleted_at", null).eq("thumb_path", key),
    db.from("showcase_works").select("id", count).is("deleted_at", null).eq("storage_path", key),
    db.from("showcase_works").select("id", count).is("deleted_at", null).eq("cover_storage_path", key),
    db.from("hero_showcase_cards").select("id", count).eq("storage_bucket", bucket).eq("storage_path", key),
    db.from("studio_promo_windows").select("id", count).eq("storage_bucket", bucket).eq("storage_path", key),
    db.from("storage_file_refs").select("file_id", count).eq("bucket", bucket).eq("object_path", key).neq("source_table", "content_marked_copies"),
  ];
  let total = 0;
  for (const result of await Promise.all(queries)) {
    if (result.error || !Number.isFinite(result.count) || result.count < 0) throw new Error("template_references_unknown");
    total += result.count;
  }
  return total;
}

export async function templateRightsFacts(db: Db, id: string): Promise<RightsFacts | null> {
  const file = await db.from("catalog_template_retired_files").select("template_id,role,permanently_deleted_at").eq("id", id).maybeSingle();
  if (file.error) return { incomplete: true };
  if (!file.data || file.data.permanently_deleted_at) return null;
  const template = await db.from("catalog_editable_templates").select("image_path,thumb_path,deleted_at").eq("id", file.data.template_id).maybeSingle();
  if (template.error || !template.data) return { incomplete: true };
  // A changed image also retires the old thumbnail: protect both until the new
  // image AND any saved replacement thumbnail have matching verified copies.
  const current = template.data.deleted_at ? [] : [template.data.image_path, template.data.thumb_path].filter((key): key is string => typeof key === "string" && key.length > 0);
  let protectedReplacement = true;
  for (const key of current) {
    const copies = await db.from("storage_placements").select("provider,status,checksum,verified_at").eq("object_key", key);
    if (copies.error) return { incomplete: true };
    const verified = (provider: string): string | null => {
      const row = (copies.data ?? []).find((c: { provider: string; status: string; checksum: string | null; verified_at: string | null }) => c.provider === provider && c.status === "present" && !!c.verified_at && /^[a-f0-9]{64}$/i.test(c.checksum ?? ""));
      return row?.checksum?.toLowerCase() ?? null;
    };
    const primary = verified("r2");
    if (!primary || primary !== verified("b2")) protectedReplacement = false;
  }
  return { templateCleanup: await templateCleanupEnabled(db), templateReplacementProtected: protectedReplacement };
}
