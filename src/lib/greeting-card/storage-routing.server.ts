// Server-only: pins the storage provider of a Create Card order.
//
// The first card of an order reads the routing setting once; every later
// variant of the same order reuses the provider recorded on that order's
// earlier cards, so an administrator switching the setting mid-order never
// splits one project across providers. Existing cards keep their own
// recorded provider for ever.
import { resolveNewProjectRouting, R2_BUCKET_MARKER } from "@/lib/storage/customer-files.server";

export type CardRouting = "r2" | "legacy";

/** Provider of an existing card row; pre-pinning rows follow their file. */
export function routingOfCard(row: { storage_routing?: string | null; storage_bucket?: string | null }): CardRouting {
  if (row.storage_routing === "r2" || row.storage_routing === "legacy") return row.storage_routing;
  return row.storage_bucket === R2_BUCKET_MARKER ? "r2" : "legacy";
}

export async function pinnedRoutingForNewCard(userId: string, sessionKey: string): Promise<CardRouting> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  if (sessionKey) {
    const session = await supabaseAdmin.from("user_card_attempt_sessions").select("id,generation_package_id").eq("user_id",userId).eq("session_key",sessionKey).single();
    if (session.error) throw new Error("storage_routing_unavailable");
    const packageId = session.data.generation_package_id ?? session.data.id;
    const { data, error } = await supabaseAdmin
      .from("user_greeting_cards")
      .select("storage_routing, storage_bucket")
      .eq("user_id", userId)
      .or(`generation_package_id.eq.${packageId},attempt_session_key.eq.${sessionKey}`)
      .order("created_at", { ascending: true })
      .limit(1);
    if (error) throw new Error("storage_routing_unavailable");
    if (data?.[0]) return routingOfCard(data[0]);
  }
  return resolveNewProjectRouting("create_card", userId);
}

/**
 * Signed read of one Create Card file at its recorded provider. An R2 key
 * outside the owner's own standard-card namespace is never signed.
 */
export async function signCardFile(bucket: string | null | undefined, path: string | null | undefined, ownerId: string, seconds: number): Promise<string | null> {
  const cf = await import("@/lib/storage/customer-files.server");
  if (bucket === cf.R2_BUCKET_MARKER && (!path || !cf.isOwnedCustomerKey(path, ownerId, "create_card"))) return null;
  return cf.signedCustomerUrl(bucket, path, seconds);
}

/**
 * Stores a copy of a card picture for the administrator drafts area. R2
 * cards keep it in R2 (working/), legacy cards in the legacy drafts bucket.
 */
export async function archiveCardPictureForDrafts(card: { id: string; user_id: string; storage_bucket: string | null; storage_path: string; storage_routing?: string | null }, legacyDraftBucket: string, legacyCardBucket: string): Promise<{ bucket: string; path: string } | null> {
  const cf = await import("@/lib/storage/customer-files.server");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const bytes = await cf.readCustomerFile(card.storage_bucket ?? legacyCardBucket, card.storage_path);
  if (!bytes) return null;
  const name = card.storage_path.split("/").pop() ?? `${card.id}.webp`;
  if (routingOfCard(card) === "r2") {
    cf.requireR2();
    const ext = name.includes(".") ? name.split(".").pop() : "webp";
    return cf.storeCustomerFileInR2({ userId: card.user_id, product: "create_card", projectId: card.id, stage: "working", fileName: `draft.${ext}`, bytes, contentType: ext === "png" ? "image/png" : ext === "jpg" || ext === "jpeg" ? "image/jpeg" : "image/webp" });
  }
  const path = `${card.user_id}/${name}`;
  const up = await supabaseAdmin.storage.from(legacyDraftBucket).upload(path, bytes, { contentType: "image/webp", upsert: true });
  if (up.error) return null;
  return { bucket: legacyDraftBucket, path };
}
