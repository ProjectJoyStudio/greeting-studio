// Server-only: read model and settings save for the Showcase file cleanup panel
// in Storage Management. It never deletes anything: removal stays with the
// verified cleanup engine (src/lib/cleanup) and its own checks.
export type ShowcaseFileProtection = "in_use" | "replacement_unprotected" | "none" | "unknown";
export interface ShowcaseCleanupFile {
  id: string;
  role: "media" | "cover";
  contentType: string | null;
  sizeBytes: number | null;
  reason: string;
  retiredAt: string;
  purgeAfter: string | null;
  protection: ShowcaseFileProtection;
  cleanupStatus: string | null;
}
export interface ShowcaseCleanupPanel {
  enabled: boolean;
  retentionDays: number | null;
  updatedAt: string | null;
  total: number;
  files: ShowcaseCleanupFile[];
}
export const SHOWCASE_CLEANUP_PAGE = 20;

type Loose = { from: (table: string) => any; rpc: (fn: string, args: Record<string, unknown>) => any };
async function admin(): Promise<Loose> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as Loose;
}

export async function loadShowcaseCleanupPanel(page: number): Promise<ShowcaseCleanupPanel> {
  const db = await admin();
  const config = await db.from("showcase_cleanup_config").select("cleanup_enabled,retention_days,updated_at").eq("id", true).maybeSingle();
  if (config.error || !config.data) throw new Error("load_failed");
  const list = await db.from("showcase_retired_files")
    .select("id,work_id,role,storage_path,content_type,reason,retired_at,purge_after", { count: "exact" })
    .is("permanently_deleted_at", null).order("retired_at", { ascending: false }).order("id")
    .range((page - 1) * SHOWCASE_CLEANUP_PAGE, page * SHOWCASE_CLEANUP_PAGE - 1);
  if (list.error && list.error.code !== "PGRST103") throw new Error("load_failed");
  const rows = (list.data ?? []) as { id: string; work_id: string; role: "media" | "cover"; storage_path: string; content_type: string | null; reason: string; retired_at: string; purge_after: string | null }[];
  const base = { enabled: config.data.cleanup_enabled === true, retentionDays: config.data.retention_days ?? null, updatedAt: config.data.updated_at ?? null, total: list.count ?? 0 };
  if (!rows.length) return { ...base, files: [] };

  const paths = rows.map((row) => row.storage_path);
  const workIds = [...new Set(rows.map((row) => row.work_id))];
  // The same uses the cleanup engine counts before a deletion; any failed read
  // leaves the protection "unknown" instead of claiming a file is free.
  const [mediaUse, coverUse, hero, promo, refs, works, sizes, operations] = await Promise.all([
    db.from("showcase_works").select("storage_path").is("deleted_at", null).in("storage_path", paths),
    db.from("showcase_works").select("cover_storage_path").is("deleted_at", null).in("cover_storage_path", paths),
    db.from("hero_showcase_cards").select("storage_path").eq("storage_bucket", "r2").in("storage_path", paths),
    db.from("studio_promo_windows").select("storage_path").eq("storage_bucket", "r2").in("storage_path", paths),
    db.from("storage_file_refs").select("object_path").eq("bucket", "r2").in("object_path", paths),
    db.from("showcase_works").select("id,storage_path,cover_storage_path,deleted_at").in("id", workIds),
    db.from("storage_placements").select("object_key,size_bytes").eq("provider", "r2").in("object_key", paths),
    db.from("cleanup_operations").select("entity_id,status").eq("entity_type", "showcase_file").in("entity_id", rows.map((row) => row.id)),
  ]);
  const usesKnown = ![mediaUse, coverUse, hero, promo, refs, works].some((result) => result.error);
  const used = new Set<string>();
  if (usesKnown) {
    for (const row of mediaUse.data ?? []) used.add(row.storage_path);
    for (const row of coverUse.data ?? []) used.add(row.cover_storage_path);
    for (const row of [...(hero.data ?? []), ...(promo.data ?? [])]) used.add(row.storage_path);
    for (const row of refs.data ?? []) used.add(row.object_path);
  }
  const workById = new Map<string, { storage_path: string | null; cover_storage_path: string | null; deleted_at: string | null }>();
  for (const work of works.data ?? []) workById.set(work.id, work);
  const current = (row: { work_id: string; role: string }) => {
    const work = workById.get(row.work_id);
    return !work || work.deleted_at ? null : row.role === "cover" ? work.cover_storage_path : work.storage_path;
  };
  const currentKeys = [...new Set(rows.map(current).filter((key): key is string => !!key))];
  const verified = new Map<string, Set<string>>();
  let copiesKnown = true;
  if (currentKeys.length) {
    const copies = await db.from("storage_placements").select("object_key,provider,status,checksum,verified_at").in("object_key", currentKeys);
    copiesKnown = !copies.error;
    for (const copy of copies.data ?? []) {
      if (copy.status !== "present" || !copy.checksum || !copy.verified_at) continue;
      verified.set(copy.object_key, (verified.get(copy.object_key) ?? new Set<string>()).add(copy.provider));
    }
  }
  const sizeOf = new Map<string, number>();
  for (const row of sizes.data ?? []) if (typeof row.size_bytes === "number") sizeOf.set(row.object_key, row.size_bytes);
  const statusOf = new Map<string, string>();
  for (const row of operations.data ?? []) statusOf.set(row.entity_id, row.status);

  return {
    ...base,
    files: rows.map((row) => {
      const key = current(row);
      const protection: ShowcaseFileProtection = !usesKnown || !copiesKnown || !workById.has(row.work_id) ? "unknown"
        : used.has(row.storage_path) ? "in_use"
          : key && !(verified.get(key)?.has("r2") && verified.get(key)?.has("b2")) ? "replacement_unprotected" : "none";
      return {
        id: row.id, role: row.role, contentType: row.content_type, sizeBytes: sizeOf.get(row.storage_path) ?? null,
        reason: row.reason, retiredAt: row.retired_at, purgeAfter: row.purge_after, protection,
        cleanupStatus: operations.error ? null : statusOf.get(row.id) ?? "NONE",
      };
    }),
  };
}

/** One database step: switch, period, recalculated dates and the action history entry. */
export async function saveShowcaseCleanupSettings(actor: string, enabled: boolean, retentionDays: number | null) {
  const db = await admin();
  const { data, error } = await db.rpc("admin_save_showcase_cleanup", { _actor: actor, _enabled: enabled, _retention_days: retentionDays });
  if (error || !data) throw new Error(error?.message?.includes("retention_required") ? "retention_required" : "save_failed");
  return { enabled: data.cleanup_enabled === true, retentionDays: (data.retention_days as number | null) ?? null };
}
