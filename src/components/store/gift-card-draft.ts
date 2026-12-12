// The unfinished gift card of this browser: kept in localStorage only while
// purchases do not exist. No server record, no audio, no credentials. The
// shape is the one a purchased gift will later take over as it is: amount,
// design, the accepted greeting with its font — plus what is still in the
// editor's fields. Browser only: call from effects or handlers.
import { GIFT_FONT_VALUES } from "@/lib/gift-cards/model";

const KEY = "joy.gift-card.draft.v1";
export const GIFT_AMOUNTS = [10, 20, 50, 100] as const;
export type GiftAmount = (typeof GIFT_AMOUNTS)[number];
export const GIFT_AMOUNT_DEFAULT: GiftAmount = 20;
export const GIFT_GREETING_MAX = 600;
export const GIFT_KEYWORDS_MAX = 200;
export type GiftGreetingMode = "manual" | "keywords";

export interface GiftCardDraft {
  version: 1;
  amount: GiftAmount;
  /** "default" = the store's default design; "standard" = the built-in orange card; otherwise a library design. */
  design: { choice: "default" } | { choice: "standard" } | { choice: "library"; id: string };
  /** What is on the card. font null = the font the administrator set for the greeting area. */
  greeting: { text: string; font: string | null };
  /** What is still in the editor's fields. */
  editor: { mode: GiftGreetingMode; text: string; keywords: string };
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
  const editor = record(v["editor"]);
  const id = design["id"];
  const font = greeting["font"];
  return {
    version: 1,
    amount: GIFT_AMOUNTS.find((a) => a === v["amount"]) ?? GIFT_AMOUNT_DEFAULT,
    design:
      design["choice"] === "standard" ? { choice: "standard" }
        : design["choice"] === "library" && typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id) ? { choice: "library", id }
        : { choice: "default" },
    greeting: {
      text: text(greeting["text"], GIFT_GREETING_MAX).trim(),
      font: typeof font === "string" && GIFT_FONT_VALUES.includes(font) ? font : null,
    },
    editor: {
      mode: editor["mode"] === "keywords" ? "keywords" : "manual",
      text: text(editor["text"], GIFT_GREETING_MAX),
      keywords: text(editor["keywords"], GIFT_KEYWORDS_MAX),
    },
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
