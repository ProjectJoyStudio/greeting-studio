// Purchased gift cards, server side. The table is closed to browsers: every
// read and change here is for the signed-in owner only. Credits move only
// inside the database functions gift_card_purchase and
// gift_card_save_customization — never from this file.
import { service } from "./designs.server";
import {
  DEFAULT_GIFT_BACK_LAYOUT, DEFAULT_GIFT_LAYOUT, readGiftEditor, readGiftGreetingFont, readGiftLayout,
  type GiftEditorState, type GiftGreeting, type GiftPurchaseError, type GiftSaveError, type PurchasedGift,
} from "./model";

export interface GiftCustomization { designId: string | null; greeting: GiftGreeting; editor: GiftEditorState }

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const answer = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};

/**
 * Buys one gift card for exactly `amount` credits. The debit, the gift, the
 * wallet history and the design use are one database transaction; a repeat
 * with the same key charges nothing and returns the gift already bought.
 */
export async function purchaseGift(
  userId: string, input: GiftCustomization & { amount: number; purchaseKey: string },
): Promise<{ ok: true; giftId: string; reused: boolean } | { ok: false; code: GiftPurchaseError; balance?: number }> {
  const db = await service();
  const { data, error } = await db.rpc("gift_card_purchase", {
    _user_id: userId, _amount: input.amount, _design_id: input.designId, _purchase_key: input.purchaseKey,
    _greeting: input.greeting.text, _font: input.greeting.font, _editor: input.editor,
  });
  if (error) {
    console.error("Gift card purchase failed:", error.message);
    return { ok: false, code: "unavailable" };
  }
  const result = answer(data);
  const giftId = text(result["gift_id"]);
  if (result["ok"] === true && giftId) return { ok: true, giftId, reused: result["reused"] === true };
  const code = text(result["error"]);
  if (code === "insufficient_credits") {
    const balance = result["balance"];
    return { ok: false, code, ...(typeof balance === "number" ? { balance } : {}) };
  }
  return { ok: false, code: code === "design_unavailable" ? code : "unavailable" };
}

type GiftRow = {
  id: string; amount: number; status: string; purchased_at: string; revision: number;
  design_id: string | null; design_layout: unknown; back_design_id: string | null; back_layout: unknown;
  greeting_text: string; greeting_font: string | null; editor: unknown;
  share_nonce: string | null; share_token_hash: string | null; share_disabled_at: string | null; share_language: string | null;
};
type DesignRow = { id: string; name: string; category: string; bucket: string; path: string; removal_state: string | null };

/** The owner's purchased gifts, newest first, each with the design it was bought with. */
export async function listMyGifts(userId: string): Promise<PurchasedGift[]> {
  const db = await service();
  const { data, error } = await db.from("gift_cards")
    .select("id, amount, status, purchased_at, revision, design_id, design_layout, back_design_id, back_layout, greeting_text, greeting_font, editor, share_nonce, share_token_hash, share_disabled_at, share_language")
    .eq("user_id", userId).order("purchased_at", { ascending: false }).limit(200);
  if (error) throw new Error("unavailable");
  const rows = (data ?? []) as GiftRow[];
  const ids = [...new Set(rows.flatMap((r) => [r.design_id, r.back_design_id]).filter((id): id is string => Boolean(id)))];
  // A gift keeps its design even after the administrator hides it from new choices.
  const designs = new Map<string, DesignRow & { url: string }>();
  if (ids.length) {
    const found = await db.from("gift_card_designs").select("id, name, category, bucket, path, removal_state").in("id", ids);
    if (found.error) throw new Error("unavailable");
    const kept = ((found.data ?? []) as DesignRow[]).filter((d) => d.removal_state === null);
    const { signFiles } = await import("@/lib/site-design/files.server");
    const urls = await signFiles(kept, 60 * 60 * 6);
    kept.forEach((d, i) => {
      const url = urls[i];
      if (url) designs.set(d.id, { ...d, url });
    });
  }
  const { ownerShare } = await import("./share.server");
  return Promise.all(rows.map(async (r) => {
    const front = r.design_id ? designs.get(r.design_id) : undefined;
    const back = r.back_design_id ? designs.get(r.back_design_id) : undefined;
    return {
      id: r.id, amount: r.amount, status: r.status === "redeemed" ? "redeemed" : r.status === "prepared" ? "prepared" : r.status === "customized" ? "customized" : "awaiting_customization",
      purchasedAt: r.purchased_at, revision: r.revision,
      design: front
        ? { id: front.id, name: front.name, category: front.category, url: front.url, layout: readGiftLayout(r.design_layout) }
        : null,
      back: back ? { url: back.url, layout: readGiftLayout(r.back_layout, DEFAULT_GIFT_BACK_LAYOUT) } : null,
      greeting: { text: r.greeting_text, font: readGiftGreetingFont(r.greeting_font) },
      editor: readGiftEditor(r.editor),
      share: (r.status === "prepared" || r.status === "redeemed") && r.share_nonce && r.share_token_hash
        ? await ownerShare(r.id, r.share_nonce, r.share_token_hash, r.share_disabled_at !== null, r.share_language)
        : null,
    };
  }));
}

/**
 * Saves the owner's customization. `revision` is the copy the browser edited; an older copy is refused, never merged.
 * Only `confirm` (the owner's «Сохранить оформление») makes the gift "customized"; autosave never does.
 */
export async function saveGiftCustomization(
  userId: string, giftId: string, revision: number, input: GiftCustomization, confirm: boolean,
): Promise<{ ok: true; revision: number; customized: boolean } | { ok: false; code: GiftSaveError }> {
  const db = await service();
  const { data, error } = await db.rpc("gift_card_save_customization", {
    _user_id: userId, _gift_id: giftId, _revision: revision, _design_id: input.designId,
    _greeting: input.greeting.text, _font: input.greeting.font, _editor: input.editor, _confirm: confirm,
  });
  if (error) {
    console.error("Gift card customization was not saved:", error.message);
    return { ok: false, code: "unavailable" };
  }
  const result = answer(data);
  const next = result["revision"];
  if (result["ok"] === true && typeof next === "number") return { ok: true, revision: next, customized: result["status"] === "customized" };
  const code = text(result["error"]);
  return { ok: false, code: code === "conflict" || code === "not_found" || code === "design_unavailable" || code === "locked" ? code : "unavailable" };
}

/** True when this customer owns the purchased gift and it can still be customized. */
export async function ownsEditableGift(userId: string, giftId: string): Promise<boolean> {
  const db = await service();
  const { data, error } = await db.from("gift_cards").select("id")
    .eq("id", giftId).eq("user_id", userId).in("status", ["awaiting_customization", "customized"]).maybeSingle();
  if (error) throw new Error("unavailable");
  return Boolean(data);
}
