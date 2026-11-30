// Server-only: NEW customer files of Create Card, Live Cards and PVG.
//
// Each file records its own provider in the product row's bucket column:
// R2_BUCKET_MARKER means "R2 primary, B2 backup"; anything else is a legacy
// Lovable Cloud bucket. Routing for NEW files is read per product from the
// service-only storage_product_routing table; existing files never move.
import { storageFor } from "./registry.server";
import { recordPrimary, backupToReserve, writePlacement } from "./backup.server";
import { userKey } from "./keys";
import type { StorageProduct } from "./types";

export const R2_BUCKET_MARKER = "r2";
export type RoutedProduct = "create_card" | "live_card" | "pvg";
export type AssetStage = "source" | "working" | "completed";

const KEY_PRODUCT: Record<RoutedProduct, StorageProduct> = {
  create_card: "standard-card",
  live_card: "live-card",
  pvg: "personal-video-greeting",
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

/**
 * Routing for a NEW project, read once and then pinned on the project row.
 * An unexpired per-user test override wins; otherwise the product setting.
 * Unknown routing throws instead of guessing, and an explicit "r2" with R2
 * unavailable throws instead of silently writing to the legacy storage.
 */
export async function resolveNewProjectRouting(product: RoutedProduct, userId: string): Promise<"r2" | "legacy"> {
  const db = await admin();
  const { data: override, error: oErr } = await db.from("storage_routing_overrides").select("mode").eq("product", product).eq("user_id", userId).gt("expires_at", new Date().toISOString()).maybeSingle();
  if (oErr) throw new Error("storage_routing_unavailable");
  let mode = override?.mode as string | undefined;
  if (!mode) {
    const { data, error } = await db.from("storage_product_routing").select("mode").eq("product", product).maybeSingle();
    if (error || !data) throw new Error("storage_routing_unavailable");
    mode = data.mode;
  }
  if (mode !== "r2" && mode !== "legacy") throw new Error("storage_routing_unavailable");
  return mode;
}

/** Throws when a project pinned to R2 cannot write there right now. */
export function requireR2(): void {
  if (!storageFor("primary")) throw new Error("r2_unavailable");
}

/** @deprecated product-level read without pinning; kept for callers outside Create Card. */
export async function newFileProvider(product: RoutedProduct): Promise<"r2" | "legacy"> {
  try {
    const { data } = await (await admin()).from("storage_product_routing").select("mode").eq("product", product).maybeSingle();
    return data?.mode === "r2" && storageFor("primary") ? "r2" : "legacy";
  } catch {
    return "legacy";
  }
}

/** True only for an R2 key inside this owner's own product namespace. */
export function isOwnedCustomerKey(path: string, userId: string, product: RoutedProduct, projectId?: string): boolean {
  if (!UUID.test(userId)) return false;
  const prefix = `users/${userId}/${KEY_PRODUCT[product]}/`;
  if (!path.startsWith(prefix) || path.includes("..")) return false;
  const project = path.slice(prefix.length).split("/")[0] ?? "";
  return UUID.test(project) && (!projectId || project === projectId);
}

export function customerKey(userId: string, product: RoutedProduct, projectId: string, stage: AssetStage, fileName: string): string {
  if (!UUID.test(userId) || !UUID.test(projectId)) throw new Error("invalid_storage_owner");
  const safe = fileName.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 80) || "file";
  return userKey(userId, KEY_PRODUCT[product], projectId, stage, `${crypto.randomUUID()}-${safe}`);
}

/**
 * Writes one new customer file to R2, verifies it (size), records the
 * placement and starts the B2 copy. Throws on any primary failure, so the
 * caller keeps its existing failure path and never records an unverified file.
 */
export async function storeCustomerFileInR2(args: {
  userId: string; product: RoutedProduct; projectId: string; stage: AssetStage;
  fileName: string; bytes: Uint8Array; contentType: string;
  /** Use exactly this key (an idempotent, repeatable write) instead of a random one. */
  exactKey?: string;
}): Promise<{ bucket: string; path: string }> {
  const primary = storageFor("primary");
  if (!primary) throw new Error("r2_not_configured");
  if (args.exactKey && !isOwnedCustomerKey(args.exactKey, args.userId, args.product, args.projectId)) throw new Error("invalid_storage_owner");
  const key = args.exactKey ?? customerKey(args.userId, args.product, args.projectId, args.stage, args.fileName);
  const ok = await primary.put(key, args.bytes as unknown as BodyInit, args.contentType);
  if (!ok) throw new Error("r2_write_failed");
  const info = await primary.head(key);
  if (!info || info.sizeBytes !== args.bytes.byteLength) throw new Error("r2_write_unverified");
  if (!(await recordPrimary(key))) throw new Error("r2_record_failed");
  // The SHA-256 of the exact bytes written; the B2 copy is compared against it.
  const digest = "sha256:" + Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", args.bytes as unknown as BufferSource)), b => b.toString(16).padStart(2, "0")).join("");
  const stored = await primary.digest(key);
  if (stored.checksum !== digest || stored.sizeBytes !== args.bytes.byteLength) throw new Error("r2_write_unverified");
  await writePlacement(key, primary.id, { role: "primary", status: "present", checksum: digest });
  // Reserve copy: failures are recorded with retry and never reach the customer.
  try { await backupToReserve(key); } catch { /* recorded/retried by the backup scheduler */ }
  return { bucket: R2_BUCKET_MARKER, path: key };
}

/** Key without a random part, so a repeated write of the same asset lands on the same object. */
export function exactCustomerKey(userId: string, product: RoutedProduct, projectId: string, stage: AssetStage, fileName: string): string {
  if (!UUID.test(userId) || !UUID.test(projectId)) throw new Error("invalid_storage_owner");
  const safe = fileName.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 80) || "file";
  return userKey(userId, KEY_PRODUCT[product], projectId, stage, safe);
}

/** Short-lived signed PUT for a browser upload to one exact R2 key. */
export async function signedCustomerUpload(key: string, contentType: string, seconds = 900): Promise<string> {
  const primary = storageFor("primary");
  if (!primary) throw new Error("r2_not_configured");
  const url = await primary.signedWriteUrl(key, seconds, contentType);
  if (!url) throw new Error("r2_unavailable");
  return url;
}

/**
 * Adopts a file the browser uploaded with a signed PUT: verifies it exists,
 * computes its SHA-256 from the stored bytes (bounded range reads), records
 * the primary placement and starts the B2 copy. Throws when unverified.
 */
export async function adoptUploadedCustomerFile(key: string, minBytes = 1): Promise<{ bucket: string; path: string; sizeBytes: number }> {
  const primary = storageFor("primary");
  if (!primary) throw new Error("r2_not_configured");
  const info = await primary.head(key);
  if (!info || info.sizeBytes < minBytes) throw new Error("r2_write_unverified");
  if (!(await recordPrimary(key))) throw new Error("r2_record_failed");
  const stored = await primary.digest(key);
  if (!stored.checksum || stored.sizeBytes !== info.sizeBytes) throw new Error("r2_write_unverified");
  await writePlacement(key, primary.id, { role: "primary", status: "present", checksum: stored.checksum });
  try { await backupToReserve(key); } catch { /* recorded/retried by the backup scheduler */ }
  return { bucket: R2_BUCKET_MARKER, path: key, sizeBytes: info.sizeBytes };
}

/** One signed read URL for a file on either provider. Never public. */
export async function signedCustomerUrl(bucket: string | null | undefined, path: string | null | undefined, seconds: number): Promise<string | null> {
  if (!bucket || !path) return null;
  if (bucket === R2_BUCKET_MARKER) {
    const primary = storageFor("primary");
    return primary ? primary.signedReadUrl(path, Math.min(seconds, 60 * 60 * 24 * 7)) : null;
  }
  const res = await (await admin()).storage.from(bucket).createSignedUrl(path, seconds);
  return res.data?.signedUrl ?? null;
}

/** Bytes of a file on either provider. */
export async function readCustomerFile(bucket: string, path: string): Promise<Uint8Array | null> {
  if (bucket === R2_BUCKET_MARKER) return storageFor("primary")?.getBytes(path) ?? null;
  const dl = await (await admin()).storage.from(bucket).download(path);
  return dl.data ? new Uint8Array(await dl.data.arrayBuffer()) : null;
}
