// Sending a purchased gift: preparing it once, the owner's link, and the
// public read for the recipient. The database keeps only the SHA-256 of the
// link token; the owner's copy is recomputed here from the gift's nonce and
// the server secret GIFT_SHARE_SECRET. The token is never logged. The
// recipient is served only from the frozen snapshot made at preparation.
import { service } from "./designs.server";
import {
  DEFAULT_GIFT_BACK_LAYOUT, readGiftGreetingFont, readGiftLayout,
  type GiftLayout, type GiftRedeemError, type GiftShareError, type GiftShareState, type SharedGift,
} from "./model";
import { readGiftShareLang, type GiftShareLang } from "./share-message";

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : null;

function base64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function sha256Hex(value: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
}
/** The gift's one link token: 256 bits, unguessable without the server secret. null = the secret is not available. */
async function tokenFor(giftId: string, nonce: string): Promise<string | null> {
  const secret = process.env["GIFT_SHARE_SECRET"];
  if (!secret || secret.length < 32) return null;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`gift-share:v1:${giftId}:${nonce}`));
  return base64Url(new Uint8Array(mac));
}

/** What the owner sees of a prepared gift's link. A link the administration switched off gives no address. */
export async function ownerShare(giftId: string, nonce: string, tokenHash: string, disabled: boolean, language: unknown): Promise<GiftShareState> {
  const lang = readGiftShareLang(language);
  if (disabled) return { active: false, token: null, language: lang };
  const token = await tokenFor(giftId, nonce);
  return { active: true, token: token && (await sha256Hex(token)) === tokenHash ? token : null, language: lang };
}

/**
 * Prepares the gift for sending: freezes its snapshot and records the hash of
 * its one token together with the buyer's current website language, in which
 * the sharing message is written from then on. A repeat returns the same link
 * and the language saved the first time; nothing is bought or charged.
 */
export async function prepareGiftShare(
  userId: string, giftId: string, revision: number, language: GiftShareLang,
): Promise<{ ok: true; share: GiftShareState } | { ok: false; code: GiftShareError }> {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const nonce = base64Url(bytes);
  const token = await tokenFor(giftId, nonce);
  if (!token) {
    console.error("Gift sharing is not configured: the link secret is missing.");
    return { ok: false, code: "unavailable" };
  }
  const db = await service();
  const { data, error } = await db.rpc("gift_card_prepare_share", {
    _user_id: userId, _gift_id: giftId, _revision: revision, _nonce: nonce, _token_hash: await sha256Hex(token), _language: language,
  });
  if (error) {
    console.error("Gift card was not prepared for sending:", error.message);
    return { ok: false, code: "unavailable" };
  }
  const result = record(data) ?? {};
  if (result["ok"] === true) {
    return { ok: true, share: await ownerShare(giftId, text(result["nonce"]), text(result["token_hash"]), result["disabled"] === true, result["language"]) };
  }
  const code = text(result["error"]);
  return { ok: false, code: code === "not_customized" || code === "conflict" || code === "not_found" || code === "design_unavailable" ? code : "unavailable" };
}

type Side = { bucket: string; path: string; mimeType: string; layout: unknown };
type Snapshot = { redeemed: boolean; amount: number; greetingText: string; greetingFont: string | null; front: Side | null; back: Side | null };

function sideOf(value: unknown): Side | null | undefined {
  if (value === null || value === undefined) return null;
  const v = record(value);
  const bucket = text(v?.["bucket"]);
  const path = text(v?.["path"]);
  // A recorded side without its file is damaged, not "no picture".
  if (!v || !bucket || !path) return undefined;
  return { bucket, path, mimeType: text(v["mime_type"]), layout: v["layout"] };
}

/** The frozen gift behind an active link (prepared, or already redeemed), or null for a malformed, unknown or switched-off one. */
async function snapshotByToken(token: string): Promise<Snapshot | null> {
  if (!TOKEN.test(token)) return null;
  const db = await service();
  const { data, error } = await db.from("gift_cards").select("share_snapshot, status")
    .eq("share_token_hash", await sha256Hex(token)).in("status", ["prepared", "redeemed"]).is("share_disabled_at", null).maybeSingle();
  if (error) throw new Error("unavailable");
  const snap = record(data?.share_snapshot);
  if (!snap || snap["version"] !== 1) return null;
  const amount = snap["amount"];
  const front = sideOf(snap["front"]);
  const back = sideOf(snap["back"]);
  if (typeof amount !== "number" || front === undefined || back === undefined) return null;
  return { redeemed: data?.status === "redeemed", amount, greetingText: text(snap["greeting_text"]), greetingFont: readGiftGreetingFont(snap["greeting_font"]), front, back };
}

/** PUBLIC: what the recipient's page draws. No owner, wallet or gift identifiers leave the server. */
export async function loadSharedGift(token: string): Promise<{ gift: SharedGift; hasImage: boolean; redeemed: boolean } | null> {
  const snap = await snapshotByToken(token);
  if (!snap) return null;
  const sides = [snap.front, snap.back].filter((s): s is Side => s !== null);
  const { signFiles } = await import("@/lib/site-design/files.server");
  const urls = await signFiles(sides, 60 * 60 * 6);
  const drawn = (side: Side | null, defaults?: GiftLayout): { url: string; layout: GiftLayout } | null | undefined => {
    if (!side) return null;
    const url = urls[sides.indexOf(side)];
    // The gift is shown as it was frozen or not at all — never with another picture.
    return url ? { url, layout: readGiftLayout(side.layout, defaults) } : undefined;
  };
  const front = drawn(snap.front);
  const back = drawn(snap.back, DEFAULT_GIFT_BACK_LAYOUT);
  if (front === undefined || back === undefined) return null;
  return {
    gift: { amount: snap.amount, greeting: { text: snap.greetingText, font: snap.greetingFont }, front, back },
    hasImage: snap.front !== null,
    redeemed: snap.redeemed,
  };
}

/** PUBLIC: the frozen front picture for messaging-app previews. It holds no text, so no greeting is exposed. */
export async function sharedGiftImage(token: string): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  const snap = await snapshotByToken(token);
  if (!snap?.front) return null;
  const { readStoredFile } = await import("@/lib/site-design/files.server");
  // Release check for AI content marking: the picture that is sent is drawn from this artwork,
  // so the artwork handed out is the marked copy when one is recorded, and nothing while a
  // required marking is missing under enforcement. While marking is off it passes unchanged.
  let file = { bucket: snap.front.bucket, path: snap.front.path };
  {
    const marking = await import("@/lib/content-marking/products.server");
    const gate = await marking.openReleaseGate();
    const designId = gate.active ? /^system\/gift-cards\/designs\/([0-9a-f-]{36})\./i.exec(snap.front.path)?.[1] : undefined;
    if (designId) {
      const release = await gate.release({ key: marking.contentKeys.giftDesign(designId), file }, { process: false });
      if (!release.allowed) return null;
      if (release.marked) file = release.file;
    }
  }
  const bytes = await readStoredFile(file.bucket, file.path);
  if (!bytes) return null;
  const type = /^image\/(png|jpeg|webp)$/.test(snap.front.mimeType) ? snap.front.mimeType
    : snap.front.path.endsWith(".png") ? "image/png" : snap.front.path.endsWith(".webp") ? "image/webp" : "image/jpeg";
  return { bytes, contentType: type };
}

/**
 * «Активировать подарок»: the signed-in recipient receives the gift's reserved
 * credits, once. Everything is decided inside the database function
 * gift_card_redeem (row lock, own-gift refusal, wallet credit and history in
 * one transaction); a repeat by the same recipient answers ok and adds nothing.
 */
export async function redeemSharedGift(
  userId: string, token: string,
): Promise<{ ok: true; credited: number } | { ok: false; code: GiftRedeemError }> {
  if (!TOKEN.test(token)) return { ok: false, code: "not_found" };
  const db = await service();
  const { data, error } = await db.rpc("gift_card_redeem", { _user_id: userId, _token_hash: await sha256Hex(token) });
  if (error) {
    console.error("Gift card was not redeemed:", error.message);
    return { ok: false, code: "unavailable" };
  }
  const result = record(data) ?? {};
  const credited = result["credited"];
  if (result["ok"] === true && typeof credited === "number") return { ok: true, credited };
  const code = text(result["error"]);
  return { ok: false, code: code === "not_found" || code === "already_redeemed" || code === "own_gift" ? code : "unavailable" };
}

/**
 * Whether the signed-in user is the recipient who already activated the gift
 * behind this link. Read-only: it never redeems and never issues credits; it
 * only lets that recipient's page show the confirmation again.
 */
export async function isMyRedeemedGift(userId: string, token: string): Promise<boolean> {
  if (!TOKEN.test(token)) return false;
  const db = await service();
  const { data, error } = await db.from("gift_cards").select("id")
    .eq("share_token_hash", await sha256Hex(token)).eq("status", "redeemed").eq("redeemed_by", userId).is("share_disabled_at", null).maybeSingle();
  if (error) throw new Error("unavailable");
  return data !== null;
}
