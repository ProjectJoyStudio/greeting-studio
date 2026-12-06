// Server-only: storage provider of a Live Card project.
//
// The project is the creation session (a UUID). Its first picture reads the
// routing setting once and pins it on that picture row; every later picture,
// animation and final file of the same session follows the pinned provider.
// Existing rows keep the provider recorded in their own bucket column.
import {
  R2_BUCKET_MARKER, resolveNewProjectRouting, requireR2, storeCustomerFileInR2,
  exactCustomerKey, signedCustomerUrl, readCustomerFile,
} from "@/lib/storage/customer-files.server";

export type LiveRouting = "r2" | "legacy";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function routingOfLiveCard(row: { storage_routing?: string | null; storage_bucket?: string | null }): LiveRouting {
  if (row.storage_routing === "r2" || row.storage_routing === "legacy") return row.storage_routing;
  return row.storage_bucket === R2_BUCKET_MARKER ? "r2" : "legacy";
}

/** True for a key inside the Live Card namespace of some customer project. */
export function isLiveCardKey(path: string): boolean {
  return /^users\/[0-9a-f-]{36}\/live-card\/[0-9a-f-]{36}\/(source|working|completed)\/[^/]+$/i.test(path) && !path.includes("..");
}

/** Owner and project encoded in an R2 Live Card key. */
export function liveKeyParts(path: string): { userId: string; projectId: string } | null {
  if (!isLiveCardKey(path)) return null;
  const [, userId, , projectId] = path.split("/");
  return userId && projectId ? { userId, projectId } : null;
}

export async function pinnedRoutingForLiveSession(userId: string, sessionId: string | null): Promise<LiveRouting> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  if (sessionId) {
    await (await import("./retention.server")).reserveLiveWrite(userId,sessionId);
    const { data, error } = await supabaseAdmin
      .from("live_greeting_cards")
      .select("storage_routing, storage_bucket")
      .eq("user_id", userId)
      .eq("session_id", sessionId)
      .order("created_at", { ascending: true })
      .limit(1);
    if (error) throw new Error("storage_routing_unavailable");
    if (data?.[0]) return routingOfLiveCard(data[0] as never);
  }
  return resolveNewProjectRouting("live_card", userId);
}

/** A stable project id: the session when it is a UUID, otherwise a new one. */
export function liveProjectId(sessionId: string | null): string {
  return sessionId && UUID.test(sessionId) ? sessionId : crypto.randomUUID();
}

/** Stores a source picture at the pinned provider. */
export async function storeLiveSourceImage(args: {
  routing: LiveRouting; userId: string; projectId: string; legacyBucket: string;
  bytes: Uint8Array; contentType: string; extension: string;
}): Promise<{ bucket: string; path: string }> {
  if (args.routing === "r2") {
    requireR2();
    return storeCustomerFileInR2({ userId: args.userId, product: "live_card", projectId: args.projectId, stage: "source", fileName: `image.${args.extension}`, bytes: args.bytes, contentType: args.contentType });
  }
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const path = `${args.userId}/${crypto.randomUUID()}.${args.extension}`;
  const up = await supabaseAdmin.storage.from(args.legacyBucket).upload(path, args.bytes, { contentType: args.contentType, upsert: false });
  if (up.error) throw new Error("storage_failed");
  return { bucket: args.legacyBucket, path };
}

/**
 * Stores the finished animation next to its source picture. An R2 project
 * uses one exact key per animation, so a repeated poll or callback rewrites
 * the same object instead of creating a duplicate.
 */
export async function storeLiveAnimation(args: {
  sourceBucket: string | null; sourcePath: string | null; ownerId: string; animationId: string;
  legacyBucket: string; bytes: Uint8Array; contentType: string; extension: string;
}): Promise<{ bucket: string; path: string }> {
  if (args.sourceBucket === R2_BUCKET_MARKER) {
    requireR2();
    const parts = args.sourcePath ? liveKeyParts(args.sourcePath) : null;
    if (!parts) throw new Error("invalid_storage_owner");
    const key = exactCustomerKey(parts.userId, "live_card", parts.projectId, "working", `animation-${args.animationId}.${args.extension}`);
    return storeCustomerFileInR2({ userId: parts.userId, product: "live_card", projectId: parts.projectId, stage: "working", fileName: "", bytes: args.bytes, contentType: args.contentType, exactKey: key });
  }
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const path = `${args.ownerId}/${args.animationId}.${args.extension}`;
  const up = await supabaseAdmin.storage.from(args.legacyBucket).upload(path, args.bytes, { contentType: args.contentType, upsert: true });
  if (up.error) throw new Error(up.error.message);
  return { bucket: args.legacyBucket, path };
}

/** Exact R2 key of the final deliverable of one animation of an R2 project. */
export function liveFinalKey(sourcePath: string, animationId: string, extension: string): string {
  const parts = liveKeyParts(sourcePath);
  if (!parts) throw new Error("invalid_storage_owner");
  const ext = /^(mp4|webm)$/.test(extension) ? extension : "mp4";
  return exactCustomerKey(parts.userId, "live_card", parts.projectId, "completed", `final-${animationId}.${ext}`);
}

/** Signed read of a Live Card file at its recorded provider. */
export async function signLiveFile(bucket: string | null | undefined, path: string | null | undefined, seconds: number): Promise<string | null> {
  if (!bucket || !path) return null;
  if (bucket === R2_BUCKET_MARKER && !isLiveCardKey(path)) return null;
  return signedCustomerUrl(bucket, path, seconds);
}

export async function readLiveFile(bucket: string, path: string): Promise<Uint8Array | null> {
  if (bucket === R2_BUCKET_MARKER && !isLiveCardKey(path)) return null;
  return readCustomerFile(bucket, path);
}
