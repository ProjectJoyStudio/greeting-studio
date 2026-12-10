// Server-only: where the files of ONE video greeting project live.
//
// Each project is pinned once (pvg_projects.storage_routing) and every
// project-owned file it writes afterwards follows that pin. Each file still
// records its own provider in its row's bucket column ("r2" = R2 primary with
// a B2 backup), so reads never guess. Shared libraries (voice library,
// reusable personal voice profiles, platform music) are not routed here.
import {
  R2_BUCKET_MARKER,
  resolveNewProjectRouting,
  requireR2,
  storeCustomerFileInR2,
  customerKey,
  signedCustomerUrl,
  readCustomerFile,
  isOwnedCustomerKey,
  exactCustomerKey,
  signedCustomerUpload,
  adoptUploadedCustomerFile,
  type AssetStage,
} from "@/lib/storage/customer-files.server";

export { R2_BUCKET_MARKER };
export type PvgRouting = "r2" | "legacy";

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

const PVG_KEY = /^users\/[0-9a-f-]{36}\/personal-video-greeting\/[0-9a-f-]{36}\/(source|working|completed)\//i;

/** Pins a NEW project's provider (called right after the row is created). */
export async function pinNewPvgProject(projectId: string, userId: string): Promise<PvgRouting> {
  const mode = await resolveNewProjectRouting("pvg", userId);
  const db = await admin();
  await db.from("pvg_projects").update({ storage_routing: mode } as never).eq("id", projectId).is("storage_routing", null);
  return pvgProjectRouting(projectId);
}

/** The project's pinned provider. A missing pin is pinned now, before any write. */
export async function pvgProjectRouting(projectId: string): Promise<PvgRouting> {
  const db = await admin();
  const { data, error } = await db.from("pvg_projects").select("user_id, storage_routing").eq("id", projectId).maybeSingle();
  if (error || !data) throw new Error("project_not_found");
  const row = data as { user_id: string; storage_routing: string | null };
  if (row.storage_routing === "r2" || row.storage_routing === "legacy") return row.storage_routing;
  return pinNewPvgProject(projectId, row.user_id);
}

/**
 * Writes one project-owned file to the project's pinned provider. An R2
 * project never falls back to Lovable Cloud: any R2 failure throws.
 */
export async function storePvgFile(args: {
  projectId: string; userId: string; stage: AssetStage; fileName: string;
  bytes: Uint8Array; contentType: string;
  legacyBucket: string; legacyPath: string; upsert?: boolean;
  /** Pass a known routing to skip the lookup (already resolved by the caller). */
  routing?: PvgRouting;
}): Promise<{ bucket: string; path: string }> {
  const routing = args.routing ?? (await pvgProjectRouting(args.projectId));
  if (routing === "r2") {
    requireR2();
    // One key for every try: a repeated write lands on the same object, so a
    // passing storage fault never discards a result that was already paid for
    // and never leaves a second copy behind.
    const exactKey = customerKey(args.userId, "pvg", args.projectId, args.stage, args.fileName);
    let failure: unknown = new Error("r2_write_failed");
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await storeCustomerFileInR2({
          userId: args.userId, product: "pvg", projectId: args.projectId, stage: args.stage,
          fileName: args.fileName, bytes: args.bytes, contentType: args.contentType, exactKey,
        });
      } catch (err) {
        failure = err;
        const code = err instanceof Error ? err.message : "";
        if (code === "r2_not_configured" || code === "invalid_storage_owner") break;
        if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
      }
    }
    throw failure;
  }
  const up = await (await admin()).storage.from(args.legacyBucket).upload(args.legacyPath, args.bytes, { contentType: args.contentType, upsert: args.upsert ?? false });
  if (up.error) throw new Error(up.error.message);
  return { bucket: args.legacyBucket, path: args.legacyPath };
}

/** True when an R2 path is acceptable for reads: inside the PVG namespace (and this owner/project when known). */
export function pvgR2PathAllowed(path: string, owner?: { userId?: string | null; projectId?: string | null }): boolean {
  if (!PVG_KEY.test(path) || path.includes("..")) return false;
  if (owner?.userId) return isOwnedCustomerKey(path, owner.userId, "pvg", owner.projectId ?? undefined);
  return true;
}

/** Signed read URL on whichever provider the file records. */
export async function pvgSignedUrl(
  bucket: string | null | undefined, path: string | null | undefined, seconds: number,
  owner?: { userId?: string | null; projectId?: string | null },
): Promise<string | null> {
  if (!bucket || !path) return null;
  if (bucket === R2_BUCKET_MARKER && !pvgR2PathAllowed(path, owner)) return null;
  return signedCustomerUrl(bucket, path, seconds);
}

export async function readPvgFile(bucket: string, path: string): Promise<Uint8Array | null> {
  if (bucket === R2_BUCKET_MARKER && !pvgR2PathAllowed(path)) return null;
  return readCustomerFile(bucket, path);
}

type FileRef = { bucket: string; path: string };
const fileKey = (file: FileRef) => `${file.bucket}\u0000${file.path}`;

/**
 * Files a final film still needs: it waits in the queue, is being sent or
 * made, or its outcome awaits a decision. The list is kept by the film record
 * itself (pvg_media_dependencies) and ends with the film's confirmed outcome.
 * A failed lookup throws: nothing is removed on a guess.
 */
export async function protectedPvgFiles(files: FileRef[]): Promise<Map<string, { projectId: string; ownerId: string }>> {
  const held = new Map<string, { projectId: string; ownerId: string }>();
  const paths = [...new Set(files.map((f) => f.path))];
  if (!paths.length) return held;
  const { data, error } = await ((await admin()) as unknown as { from: (table: string) => any })
    .from("pvg_media_dependencies")
    .select("bucket, path, project_id, owner_id")
    .is("released_at", null)
    .in("path", paths);
  if (error) throw new Error("media_protection_unavailable");
  for (const row of (data ?? []) as Array<{ bucket: string; path: string; project_id: string; owner_id: string }>) {
    held.set(fileKey(row), { projectId: row.project_id, ownerId: row.owner_id });
  }
  return held;
}

/** How many source files of this order are held by a film that is not finished. */
export async function activePvgMediaHolds(projectId: string): Promise<number> {
  const { count, error } = await ((await admin()) as unknown as { from: (table: string) => any })
    .from("pvg_media_dependencies")
    .select("id", { count: "exact", head: true })
    .eq("project_id", projectId)
    .is("released_at", null);
  if (error) throw new Error("media_protection_unavailable");
  return count ?? 0;
}

/**
 * Removes superseded Lovable Cloud files. R2 files are never deleted here:
 * physical R2/B2 deletion belongs to the verified cleanup stage only.
 * A file an unfinished film still needs is not removed: the request is
 * written down and carried out by completeDeferredPvgRemovals once the film
 * has its outcome.
 */
export async function removeLegacyPvgFiles(files: Array<{ bucket: string | null | undefined; path: string | null | undefined }>): Promise<void> {
  const wanted: FileRef[] = [];
  for (const f of files) {
    if (!f.bucket || !f.path || f.bucket === R2_BUCKET_MARKER) continue;
    wanted.push({ bucket: f.bucket, path: f.path });
  }
  if (!wanted.length) return;
  const db = await admin();
  let held: Awaited<ReturnType<typeof protectedPvgFiles>>;
  try {
    held = await protectedPvgFiles(wanted);
  } catch (err) {
    // Whether a film needs these files is unknown right now: they stay.
    console.error("Film source protection could not be read; superseded files were kept.", err);
    return;
  }
  const byBucket = new Map<string, string[]>();
  for (const f of wanted) {
    const holder = held.get(fileKey(f));
    if (holder) {
      const { error } = await (db as unknown as { from: (table: string) => any })
        .from("pvg_deferred_file_removals")
        .upsert(
          { bucket: f.bucket, path: f.path, project_id: holder.projectId, owner_id: holder.ownerId, reason: "superseded" },
          { onConflict: "bucket,path", ignoreDuplicates: true },
        );
      if (error) console.error("A postponed file removal could not be written down; the file stays.", error);
      continue;
    }
    byBucket.set(f.bucket, [...(byBucket.get(f.bucket) ?? []), f.path]);
  }
  for (const [bucket, paths] of byBucket) await db.storage.from(bucket).remove(paths);
}

/**
 * Carries out removals that were postponed because a film needed the file.
 * Each is done only when no unfinished film holds the file any more, and is
 * marked done only when storage no longer lists the file.
 * While the owner's switch for the new cleanup is off nothing is read, removed
 * or counted: every postponed request stays exactly as it was written down.
 */
export async function completeDeferredPvgRemovals(limit = 10): Promise<{ removed: number; waiting: number; paused?: true }> {
  const { pvgNewCleanupEnabled } = await import("./cleanup-switch.server");
  if (!(await pvgNewCleanupEnabled())) return { removed: 0, waiting: 0, paused: true };
  const db = await admin();
  const table = () => (db as unknown as { from: (table: string) => any }).from("pvg_deferred_file_removals");
  const pass = { removed: 0, waiting: 0 };
  const { data } = await table().select("id, bucket, path, attempts").is("removed_at", null).lt("attempts", 25)
    .order("requested_at", { ascending: true }).limit(limit);
  for (const row of (data ?? []) as Array<{ id: string; bucket: string; path: string; attempts: number }>) {
    try {
      if (row.bucket === R2_BUCKET_MARKER || (await protectedPvgFiles([row])).size > 0) { pass.waiting += 1; continue; }
      const store = db.storage.from(row.bucket);
      const removed = await store.remove([row.path]);
      if (removed.error) throw new Error(removed.error.message);
      const cut = row.path.lastIndexOf("/");
      const name = row.path.slice(cut + 1);
      const listed = await store.list(cut > 0 ? row.path.slice(0, cut) : "", { search: name, limit: 10 });
      if (listed.error || (listed.data ?? []).some((file) => file.name === name)) throw new Error("removal_not_confirmed");
      await table().update({ removed_at: new Date().toISOString(), last_error: null }).eq("id", row.id);
      pass.removed += 1;
    } catch (err) {
      pass.waiting += 1;
      await table().update({ attempts: row.attempts + 1, last_error: (err instanceof Error ? err.message : "failed").slice(0, 200) }).eq("id", row.id);
    }
  }
  return pass;
}

/** Exact, repeatable R2 key and signed PUT for a browser upload (the music mix). */
export async function pvgSignedUpload(userId: string, projectId: string, stage: AssetStage, fileName: string, contentType: string) {
  requireR2();
  const key = exactCustomerKey(userId, "pvg", projectId, stage, fileName);
  return { key, url: await signedCustomerUpload(key, contentType, 900) };
}

/** Verifies (size + SHA-256) a browser-uploaded R2 file at a server-issued key and starts its B2 copy. */
export async function adoptPvgUpload(key: string, userId: string, projectId: string) {
  if (!isOwnedCustomerKey(key, userId, "pvg", projectId) || !PVG_KEY.test(key)) throw new Error("invalid_storage_owner");
  return adoptUploadedCustomerFile(key, 1024);
}
