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
    return storeCustomerFileInR2({
      userId: args.userId, product: "pvg", projectId: args.projectId, stage: args.stage,
      fileName: args.fileName, bytes: args.bytes, contentType: args.contentType,
    });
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

/**
 * Removes superseded Lovable Cloud files. R2 files are never deleted here:
 * physical R2/B2 deletion belongs to the verified cleanup stage only.
 */
export async function removeLegacyPvgFiles(files: Array<{ bucket: string | null | undefined; path: string | null | undefined }>): Promise<void> {
  const byBucket = new Map<string, string[]>();
  for (const f of files) {
    if (!f.bucket || !f.path || f.bucket === R2_BUCKET_MARKER) continue;
    byBucket.set(f.bucket, [...(byBucket.get(f.bucket) ?? []), f.path]);
  }
  const db = await admin();
  for (const [bucket, paths] of byBucket) await db.storage.from(bucket).remove(paths);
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
