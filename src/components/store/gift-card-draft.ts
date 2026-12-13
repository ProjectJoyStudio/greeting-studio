// The unpaid gift card of the store preview: kept in this browser's
// localStorage only. No server record, no audio, no credentials. A purchase
// copies it into the gift once, on the buyer's click; after that the gift
// lives on the server and this draft never writes to it. Browser only: call
// from effects or handlers.
import {
  GIFT_AMOUNTS, GIFT_AMOUNT_DEFAULT, GIFT_GREETING_MAX, readGiftEditor, readGiftGreetingFont,
  type GiftAmount, type GiftEditorState, type GiftGreeting,
} from "@/lib/gift-cards/model";

// The amounts, limits and field shapes are the gift's own (model.ts), shared with purchased gifts.
export { GIFT_AMOUNTS, GIFT_AMOUNT_DEFAULT, GIFT_GREETING_MAX, GIFT_KEYWORDS_MAX } from "@/lib/gift-cards/model";
export type { GiftAmount, GiftGreetingMode } from "@/lib/gift-cards/model";

const KEY = "joy.gift-card.draft.v1";

export interface GiftCardDraft {
  version: 1;
  amount: GiftAmount;
  /** "default" = the store's default design; "standard" = the built-in orange card; otherwise a library design. */
  design: { choice: "default" } | { choice: "standard" } | { choice: "library"; id: string };
  /** What is on the card. font null = the font the administrator set for the greeting area. */
  greeting: GiftGreeting;
  /** What is still in the editor's fields. */
  editor: GiftEditorState;
}

export const EMPTY_GIFT_DRAFT: GiftCardDraft = {
  version: 1,
  amount: GIFT_AMOUNT_DEFAULT,
  design: { choice: "default" },
  greeting: { text: "", font: null },
  editor: { mode: "manual", text: "", keywords: "" },
};

/** True when the draft holds nothing the customer chose or wrote. */
export const isEmptyGiftDraft = (d: GiftCardDraft): boolean =>
  d.amount === GIFT_AMOUNT_DEFAULT && d.design.choice === "default" && !d.greeting.text && d.greeting.font === null &&
  d.editor.mode === "manual" && !d.editor.text && !d.editor.keywords;

const text = (value: unknown, max: number): string => (typeof value === "string" ? value.slice(0, max) : "");
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};

/** Any stored value becomes a complete, valid draft; unknown parts take the standard value. */
export function readGiftDraftValue(value: unknown): GiftCardDraft {
  const v = record(value);
  const design = record(v["design"]);
  const greeting = record(v["greeting"]);
  const id = design["id"];
  return {
    version: 1,
    amount: GIFT_AMOUNTS.find((a) => a === v["amount"]) ?? GIFT_AMOUNT_DEFAULT,
    design:
      design["choice"] === "standard" ? { choice: "standard" }
        : design["choice"] === "library" && typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id) ? { choice: "library", id }
        : { choice: "default" },
    greeting: {
      text: text(greeting["text"], GIFT_GREETING_MAX).trim(),
      font: readGiftGreetingFont(greeting["font"]),
    },
    editor: readGiftEditor(v["editor"]),
  };
}

/** The saved draft of this browser, or null when there is none or storage is closed. */
export function loadGiftDraft(): GiftCardDraft | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? readGiftDraftValue(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

/** Saves the draft; an empty one removes the record instead of storing blanks. */
export function saveGiftDraft(draft: GiftCardDraft): void {
  try {
    if (isEmptyGiftDraft(draft)) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, JSON.stringify(draft));
  } catch { /* storage is full or closed: the open window still keeps the draft */ }
}

export function clearGiftDraft(): void {
  try { window.localStorage.removeItem(KEY); } catch { /* nothing to remove */ }
}

// ---- Purchased gift: recovery copy of changes the server has not confirmed ----
// Not a draft of the gift: the server record stays the only source. This copy
// exists only while a change is unsaved, so a closed tab does not lose it. It
// is offered back to the owner — never applied by itself — and only when the
// gift still is at the revision the copy was made from.
const RECOVERY = "joy.gift-card.unsaved.v1:";

export interface GiftRecovery { designId: string | null; greeting: GiftGreeting; editor: GiftEditorState }

export function rememberGiftRecovery(giftId: string, revision: number, json: string): void {
  try { window.localStorage.setItem(RECOVERY + giftId, JSON.stringify({ revision, json })); } catch { /* storage is full or closed */ }
}

export function forgetGiftRecovery(giftId: string): void {
  try { window.localStorage.removeItem(RECOVERY + giftId); } catch { /* nothing to remove */ }
}

/** The unsaved changes kept for this gift, or null. A copy made from another revision is dropped. */
export function loadGiftRecovery(giftId: string, revision: number): GiftRecovery | null {
  try {
    const raw = window.localStorage.getItem(RECOVERY + giftId);
    if (!raw) return null;
    const stored = record(JSON.parse(raw));
    const json = stored["json"];
    if (stored["revision"] !== revision || typeof json !== "string") {
      forgetGiftRecovery(giftId);
      return null;
    }
    const v = record(JSON.parse(json));
    const greeting = record(v["greeting"]);
    const id = v["designId"];
    return {
      designId: typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id) ? id : null,
      greeting: { text: text(greeting["text"], GIFT_GREETING_MAX).trim(), font: readGiftGreetingFont(greeting["font"]) },
      editor: readGiftEditor(v["editor"]),
    };
  } catch {
    return null;
  }
}
