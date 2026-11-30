// Server-only: NEW customer files of Create Card, Live Cards and PVG.
//
// Each file records its own provider in the product row's bucket column:
// R2_BUCKET_MARKER means "R2 primary, B2 backup"; anything else is a legacy
// Lovable Cloud bucket. Routing for NEW files is read per product from the
// service-only storage_product_routing table; existing files never move.
import { storageFor } from "./registry.server";
import { recordPrimary, backupToReserve } from "./backup.server";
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

/** Server-recorded routing for NEW files; any doubt means legacy. */
export async function newFileProvider(product: RoutedProduct): Promise<"r2" | "legacy"> {
  try {
    const { data } = await (await admin()).from("storage_product_routing").select("mode").eq("product", product).maybeSingle();
    return data?.mode === "r2" && storageFor("primary") ? "r2" : "legacy";
  } catch {
    return "legacy";
  }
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
}): Promise<{ bucket: string; path: string }> {
  const primary = storageFor("primary");
  if (!primary) throw new Error("r2_not_configured");
  const key = customerKey(args.userId, args.product, args.projectId, args.stage, args.fileName);
  const ok = await primary.put(key, args.bytes as unknown as BodyInit, args.contentType);
  if (!ok) throw new Error("r2_write_failed");
  const info = await primary.head(key);
  if (!info || info.sizeBytes !== args.bytes.byteLength) throw new Error("r2_write_unverified");
  if (!(await recordPrimary(key))) throw new Error("r2_record_failed");
  // Reserve copy: failures are recorded with retry and never reach the customer.
  try { await backupToReserve(key); } catch { /* recorded/retried by the backup scheduler */ }
  return { bucket: R2_BUCKET_MARKER, path: key };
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
