// The finished picture of a prepared gift, for AI content marking (order 30.2).
// The picture that is downloaded or sent is the gift's frozen artwork with its standard texts,
// drawn in the browser. While marking is off nothing here is used and the browser's own drawing
// leaves as before. When marking is on:
//   1. the owner's browser draws the picture from the ORIGINAL frozen artwork (never from a
//      marked copy, so an icon is never drawn twice) and hands the finished picture to the server;
//   2. the server saves it once as a new file, records its origin (a composition of the gift's
//      design) and asks the central release check;
//   3. the file that leaves is the one the server releases: the marked copy when a marking is
//      required, nothing while a required marking is missing under enforcement.
// The gift link, the recipient page, redemption, credits and the frozen snapshot are not
// touched: this reads the snapshot and writes only the gift's own final_* columns.
import type { HoldKind } from "@/lib/content-marking/hold";
import { service } from "./designs.server";

export type GiftPictureExport =
  // Marking is off, or the gift has no artwork (the standard card): the browser draws it, as before.
  | { mode: "browser" }
  // Draw from this original artwork, hand the picture in, then ask again.
  | { mode: "store_first"; artwork: { base64: string; contentType: string } }
  // The file to download or send.
  | { mode: "server"; base64: string; contentType: string }
  // Nothing leaves yet. `hold` = which customer message applies; null = the picture is unavailable.
  | { mode: "held"; hold: HoldKind | null };

const MAX_BYTES = 12 * 1024 * 1024;
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const record = (value: unknown): Record<string, unknown> | null => (value && typeof value === "object" ? (value as Record<string, unknown>) : null);

interface OwnGift {
  id: string;
  front: { bucket: string; path: string; mimeType: string } | null;
  final: { bucket: string; path: string } | null;
}

/** The signed-in owner's prepared (or already redeemed) gift, read from its frozen snapshot. */
async function ownPreparedGift(userId: string, giftId: string): Promise<OwnGift | null> {
  const db = await service();
  const { data, error } = await db.from("gift_cards").select("id, share_snapshot, final_bucket, final_path")
    .eq("id", giftId).eq("user_id", userId).in("status", ["prepared", "redeemed"]).maybeSingle();
  if (error) throw new Error("unavailable");
  const snap = record(data?.share_snapshot);
  if (!data || !snap || snap["version"] !== 1) return null;
  const side = record(snap["front"]);
  const bucket = text(side?.["bucket"]);
  const path = text(side?.["path"]);
  return {
    id: String(data.id),
    front: bucket && path ? { bucket, path, mimeType: text(side?.["mime_type"]) } : null,
    final: data.final_bucket && data.final_path ? { bucket: String(data.final_bucket), path: String(data.final_path) } : null,
  };
}

const designIdOf = (path: string): string | undefined => /^system\/gift-cards\/designs\/([0-9a-f-]{36})\./i.exec(path)?.[1];

export async function giftPictureExport(userId: string, giftId: string, stored: boolean): Promise<GiftPictureExport> {
  const marking = await import("@/lib/content-marking/products.server");
  const gate = await marking.openReleaseGate();
  if (!gate.active) return { mode: "browser" };
  const gift = await ownPreparedGift(userId, giftId);
  if (!gift) return { mode: "held", hold: null };
  // The standard card has no artwork: no generator is involved in it.
  if (!gift.front) return { mode: "browser" };
  const { base64OfBytes, readStoredFile } = await import("@/lib/site-design/files.server");
  if (!gift.final) {
    if (stored) return { mode: "held", hold: null };
    const bytes = await readStoredFile(gift.front.bucket, gift.front.path);
    if (!bytes || bytes.byteLength > MAX_BYTES) return { mode: "held", hold: null };
    const type = /^image\/(png|jpeg|webp)$/.test(gift.front.mimeType) ? gift.front.mimeType
      : gift.front.path.endsWith(".png") ? "image/png" : gift.front.path.endsWith(".webp") ? "image/webp" : "image/jpeg";
    return { mode: "store_first", artwork: { base64: base64OfBytes(bytes), contentType: type } };
  }
  // An explicit download or send of this one picture: it is marked now when processing is on.
  const release = await gate.release({ key: marking.contentKeys.giftFinal(gift.id), file: gift.final });
  if (!release.allowed) return { mode: "held", hold: release.hold ?? "delayed" };
  const bytes = await readStoredFile(release.file.bucket, release.file.path);
  if (!bytes || bytes.byteLength > MAX_BYTES) return { mode: "held", hold: null };
  return { mode: "server", base64: base64OfBytes(bytes), contentType: release.file.path.endsWith(".png") ? "image/png" : "image/jpeg" };
}

/**
 * Saves the finished picture the owner's browser drew, once per gift: a later picture never
 * replaces the saved one. Only while marking is on; nothing is written otherwise.
 */
export async function storeGiftFinalPicture(userId: string, giftId: string, imageBase64: string): Promise<{ ok: boolean }> {
  const marking = await import("@/lib/content-marking/products.server");
  if (!(await marking.openReleaseGate()).active) return { ok: false };
  const gift = await ownPreparedGift(userId, giftId);
  if (!gift?.front) return { ok: false };
  if (gift.final) return { ok: true };
  const { bytesOfBase64, inspectImage, storeSystemFile } = await import("@/lib/site-design/files.server");
  const bytes = bytesOfBase64(imageBase64, MAX_BYTES);
  const image = inspectImage(bytes);
  if (!image || (image.type !== "jpeg" && image.type !== "png") || image.width > 4096 || image.height > 4096) return { ok: false };
  const sha = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as unknown as BufferSource)), (b) => b.toString(16).padStart(2, "0")).join("");
  // A new file under the gift's own folder; the frozen artwork and the design file stay as they are.
  const key = `system/gift-cards/sent/${gift.id}/${sha.slice(0, 32)}.${image.type === "png" ? "png" : "jpg"}`;
  try {
    await storeSystemFile(key, bytes, image.mime);
  } catch (error) {
    // The same picture is already stored under this name: it is used as it is.
    if (!(error instanceof Error && error.message === "conflict")) return { ok: false };
  }
  const db = await service();
  const { error } = await db.from("gift_cards")
    .update({ final_bucket: "r2", final_path: key, final_sha256: `sha256:${sha}`, final_stored_at: new Date().toISOString() })
    .eq("id", gift.id).eq("user_id", userId).is("final_path", null);
  if (error) return { ok: false };
  // Origin record: the gift's design with its standard texts placed on it. A design without a
  // recorded origin (an ordinary upload) leaves the picture unknown, and it is never labelled.
  const design = designIdOf(gift.front.path);
  await marking.noteContentOperation({
    ...marking.contentKeys.giftFinal(gift.id), media: "image", kind: "compose", operationKey: `gift_card:final:${gift.id}:${sha.slice(0, 32)}`,
    userId, projectId: gift.id,
    ...(design ? { sources: [marking.contentKeys.giftDesign(design)] } : {}),
    final: { bucket: "r2", path: key },
  });
  return { ok: true };
}
