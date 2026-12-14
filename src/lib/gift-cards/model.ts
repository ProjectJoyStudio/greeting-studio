// Gift card design library: what a design is, and how its text layers are
// laid over the background picture. Shared by the store and the admin page;
// nothing here touches the server.

import { CARD_FONTS } from "@/lib/greeting-card/types";
import type { GiftShareLang } from "./share-message";

export const GIFT_DESIGN_PERMISSION = "manage_gift_card_designs";
export const GIFT_DESIGN_MAX_BYTES = 4 * 1024 * 1024;
export const GIFT_DESIGN_MIN_WIDTH = 600;
export const GIFT_DESIGN_NAME_MAX = 120;
export const GIFT_DESIGN_CATEGORY_MAX = 60;

export interface GiftDesignRights { allowed: boolean; superAdmin: boolean }
export const NO_GIFT_DESIGN_RIGHTS: GiftDesignRights = { allowed: false, superAdmin: false };

/** The text areas of the card. Each is drawn as its own layer; the picture never holds text. */
export const GIFT_LAYERS = ["brand", "title", "amount", "description", "greeting"] as const;
export type GiftLayerId = (typeof GIFT_LAYERS)[number];
export const GIFT_LAYER_SIDE: Record<GiftLayerId, "front" | "back"> = {
  brand: "front", title: "front", amount: "front", description: "back", greeting: "back",
};

/** Texts of the ONE common reverse side, top to bottom. Its title is the card's name ("JOY Gift Card"). */
export const GIFT_BACK_LAYERS = ["title", "greeting", "amount", "description"] as const satisfies readonly GiftLayerId[];
export type GiftDesignRole = "front" | "back";

/** The site's own two fonts; every other choice comes from the greeting-card font library (CARD_FONTS). */
export const GIFT_FONTS = ["display", "sans"] as const;
export const GIFT_FONT_VALUES: readonly string[] = [...GIFT_FONTS, ...CARD_FONTS.map((f) => f.value)];
export const isSiteGiftFont = (font: string): boolean => font === "display" || font === "sans";
/** The CSS font stack of a stored font value; library stacks carry their own fallbacks for all six languages. */
export const giftFontFamily = (font: string): string =>
  font === "display" ? "var(--font-display)" : font === "sans" ? "var(--font-sans)" : font;
export const GIFT_ALIGNS = ["left", "center", "right"] as const;
export const GIFT_PLATES = ["none", "light", "dark"] as const;

export interface GiftLayer {
  /** Left edge, top edge and width of the text box, in percent of the card. */
  x: number; y: number; w: number;
  /** Height of the text area in percent of the card; 0 = down to the card's bottom edge. */
  h: number;
  /** Letter height in percent of the card's width, so text scales with the card. */
  size: number;
  /** "display" / "sans", or a font stack from the greeting-card font library. */
  font: string;
  color: string;
  align: (typeof GIFT_ALIGNS)[number];
  /** A soft backing under the text for pictures on which plain text is hard to read. */
  plate: (typeof GIFT_PLATES)[number];
}
export type GiftLayout = Record<GiftLayerId, GiftLayer>;

export const GIFT_SIZE_MIN = 2;
export const GIFT_SIZE_MAX = 16;

export const DEFAULT_GIFT_LAYOUT: GiftLayout = {
  brand: { x: 7, y: 8, w: 50, h: 0, size: 4.5, font: "display", color: "#ffffff", align: "left", plate: "none" },
  title: { x: 7, y: 48, w: 86, h: 0, size: 6.5, font: "display", color: "#ffffff", align: "left", plate: "none" },
  amount: { x: 7, y: 74, w: 86, h: 0, size: 8, font: "display", color: "#ffffff", align: "left", plate: "none" },
  greeting: { x: 10, y: 14, w: 80, h: 0, size: 5, font: "display", color: "#3b2a1a", align: "center", plate: "light" },
  description: { x: 8, y: 64, w: 84, h: 0, size: 3.2, font: "sans", color: "#3b2a1a", align: "center", plate: "light" },
};

/** The common reverse side: title on top, a fixed greeting area, the credit amount, a short explanation. */
export const DEFAULT_GIFT_BACK_LAYOUT: GiftLayout = {
  brand: DEFAULT_GIFT_LAYOUT.brand,
  title: { x: 12, y: 8, w: 76, h: 0, size: 4.4, font: "display", color: "#8a6a2f", align: "center", plate: "none" },
  greeting: { x: 12, y: 21, w: 76, h: 42, size: 4.6, font: "display", color: "#3b2a1a", align: "center", plate: "none" },
  amount: { x: 12, y: 66, w: 76, h: 0, size: 5.4, font: "display", color: "#8a6a2f", align: "center", plate: "none" },
  description: { x: 12, y: 81, w: 76, h: 0, size: 2.5, font: "sans", color: "#5b4a36", align: "center", plate: "none" },
};

const num = (value: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof value === "number" ? value : Number.NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n * 10) / 10)) : fallback;
};
const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.find((v) => v === value) ?? fallback;

/** Any stored or submitted value becomes a complete, in-range layout; unknown parts take the standard value. */
export function readGiftLayout(value: unknown, defaults: GiftLayout = DEFAULT_GIFT_LAYOUT): GiftLayout {
  const source = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const out = {} as GiftLayout;
  for (const id of GIFT_LAYERS) {
    const base = defaults[id];
    const raw = source[id] && typeof source[id] === "object" ? (source[id] as Record<string, unknown>) : {};
    const x = num(raw["x"], 0, 90, base.x);
    const y = num(raw["y"], 0, 90, base.y);
    out[id] = {
      x, y,
      // An area never reaches past the bottom edge of the card. Designs saved before areas had a height keep 0.
      h: Math.min(num(raw["h"], 0, 100, base.h), 100 - y),
      // A box never reaches past the right edge of the card.
      w: Math.min(num(raw["w"], 10, 100, base.w), 100 - x),
      size: num(raw["size"], GIFT_SIZE_MIN, GIFT_SIZE_MAX, base.size),
      font: pick(raw["font"], GIFT_FONT_VALUES, base.font),
      color: typeof raw["color"] === "string" && /^#[0-9a-fA-F]{6}$/.test(raw["color"]) ? raw["color"].toLowerCase() : base.color,
      align: pick(raw["align"], GIFT_ALIGNS, base.align),
      plate: pick(raw["plate"], GIFT_PLATES, base.plate),
    };
  }
  return out;
}

export const GIFT_LINE_HEIGHT = 1.2;
/** The card is 8:5, so its height is 62.5% of its width. */
const CARD_HEIGHT = 62.5;
/** Average letter width as a share of the letter height, for the site's two fonts. */
const GLYPH = 0.56;

/**
 * The letter size at which a text fits its box: the configured size, made
 * smaller when a longer translation would otherwise run past the box or the
 * bottom of the card. An estimate from the text's length — no measuring, so
 * the server and the browser draw the same card.
 */
export function fittedGiftSize(layer: GiftLayer, text: string): number {
  let size = layer.size;
  // A fixed area (the greeting) must hold the whole text; otherwise the room runs to the card's bottom edge.
  const room = layer.h > 0 ? Math.max(4, layer.h * CARD_HEIGHT / 100) : Math.max(4, (100 - layer.y) * CARD_HEIGHT / 100 - 3);
  const longestWord = text.split(/\s+/).reduce((max, word) => Math.max(max, word.length), 1);
  for (let pass = 0; pass < 6; pass += 1) {
    const perLine = Math.max(1, layer.w / (size * GLYPH));
    const lines = Math.max(1, Math.floor(room / (size * GIFT_LINE_HEIGHT)));
    const need = text.length / (perLine * lines);
    const wordFit = layer.w / (longestWord * GLYPH * 1.05);
    const next = Math.min(need > 1 ? size / Math.sqrt(need) : size, wordFit);
    if (next >= size - 0.01) break;
    size = next;
  }
  return Math.max(1.6, Math.round(size * 100) / 100);
}

/**
 * The area the buyer's greeting must fit. A fixed area (h > 0) is used as it
 * is; an older layout without a height gets the room down to the next text
 * below it, or to the card's bottom edge.
 */
export function giftGreetingArea(layout: GiftLayout, shown: readonly GiftLayerId[]): GiftLayer {
  const greeting = layout.greeting;
  if (greeting.h > 0) return greeting;
  const below = shown.filter((id) => id !== "greeting" && layout[id].y > greeting.y).map((id) => layout[id].y);
  const bottom = below.length > 0 ? Math.min(...below) - 2 : 97;
  return { ...greeting, h: Math.max(5, bottom - greeting.y) };
}

export type GiftDragMode = "move" | "width" | "height" | "size";
const within = (n: number, min: number, max: number): number => Math.round(Math.min(Math.max(n, min), Math.max(min, max)) * 10) / 10;

/**
 * A layer after it was dragged on the preview by dx / dy percent of the card
 * (from where the drag started). The box always stays inside the card.
 */
export function dragGiftLayer(start: GiftLayer, mode: GiftDragMode, dx: number, dy: number): GiftLayer {
  if (mode === "move") {
    return { ...start, x: within(start.x + dx, 0, Math.min(90, 100 - start.w)), y: within(start.y + dy, 0, Math.min(90, 100 - start.h)) };
  }
  if (mode === "width") return { ...start, w: within(start.w + dx, 10, 100 - start.x) };
  if (mode === "height") return { ...start, h: within(start.h + dy, 5, 100 - start.y) };
  return { ...start, size: within(start.size + (dx + dy) / 8, GIFT_SIZE_MIN, GIFT_SIZE_MAX) };
}

/** True for a light text colour, which needs a dark outline to stay readable on a picture. */
export function isLightColor(hex: string): boolean {
  const n = Number.parseInt(hex.slice(1), 16);
  return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) > 150;
}

/** What a customer is offered: published designs only. */
export interface GiftDesignPublic { id: string; name: string; category: string; url: string; layout: GiftLayout }
/** back = the published common reverse side; null = each card keeps the reverse side it had before. */
export interface GiftDesignCatalog { defaultId: string | null; designs: GiftDesignPublic[]; back: { url: string; layout: GiftLayout } | null }
export const EMPTY_GIFT_CATALOG: GiftDesignCatalog = { defaultId: null, designs: [], back: null };

export interface GiftDesignAdmin {
  id: string; name: string; category: string; url: string | null; layout: GiftLayout;
  /** back = a picture of the common reverse side; the published one is shown on every card. */
  role: GiftDesignRole;
  published: boolean; isDefault: boolean; width: number; height: number; bytes: number; mimeType: string;
  storage: { primary: string; backup: string };
  /** A permanent deletion that has started and is not finished. */
  removal: "deleting" | "partial" | null;
  createdAt: string;
}

export type GiftDesignRemovalOutcome =
  | { result: "deleted" }
  | { result: "retained"; uses: number }
  | { result: "ownership_uncertain" }
  | { result: "busy" }
  | { result: "already_deleted" }
  | { result: "not_started"; reason: string }
  | { result: "partial"; r2: string; b2: string; error: string | null };

export const GIFT_DESIGN_ERRORS = [
  "forbidden", "bad_request", "bad_image", "too_small", "too_large", "not_found", "conflict", "not_published",
  "storage_unavailable", "storage_unverified", "confirmation_required", "self_grant", "not_staff", "unavailable",
] as const;
export type GiftDesignErrorCode = (typeof GIFT_DESIGN_ERRORS)[number];
export const giftDesignErrorCode = (message: string): GiftDesignErrorCode =>
  GIFT_DESIGN_ERRORS.find((code) => code === message) ?? "unavailable";

// ---- The gift itself: amounts, the buyer's greeting, purchased gifts ----

/** The credit amounts a gift card can carry. The amount is exactly what the buyer pays in credits. */
export const GIFT_AMOUNTS = [10, 20, 50, 100] as const;
export type GiftAmount = (typeof GIFT_AMOUNTS)[number];
export const GIFT_AMOUNT_DEFAULT: GiftAmount = 20;
export const GIFT_GREETING_MAX = 600;
export const GIFT_KEYWORDS_MAX = 200;
export type GiftGreetingMode = "manual" | "keywords";

/** The buyer's greeting as it is on the card. font null = the font of the card's greeting area. */
export interface GiftGreeting { text: string; font: string | null }
/** What is still in the greeting editor's fields. */
export interface GiftEditorState { mode: GiftGreetingMode; text: string; keywords: string }

const clip = (value: unknown, max: number): string => (typeof value === "string" ? value.slice(0, max) : "");
/** A stored greeting font is kept only when it still is one of the library's fonts. */
export const readGiftGreetingFont = (value: unknown): string | null =>
  typeof value === "string" && GIFT_FONT_VALUES.includes(value) ? value : null;
/** Any stored value becomes complete editor fields. */
export function readGiftEditor(value: unknown): GiftEditorState {
  const v = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return {
    mode: v["mode"] === "keywords" ? "keywords" : "manual",
    text: clip(v["text"], GIFT_GREETING_MAX),
    keywords: clip(v["keywords"], GIFT_KEYWORDS_MAX),
  };
}

/**
 * awaiting_customization = bought, nothing confirmed yet; customized = the owner's customization is saved;
 * prepared = frozen for sending: it has its recipient link and can no longer be edited;
 * redeemed = the recipient activated it and received its credits, once.
 */
export type GiftStatus = "awaiting_customization" | "customized" | "prepared" | "redeemed";
/**
 * The owner's view of a prepared gift's link. token null = switched off by the administration, or the address
 * cannot be shown right now. language = the buyer's website language saved at preparation, for the sharing message.
 */
export interface GiftShareState { active: boolean; token: string | null; language: GiftShareLang | null }
export type GiftShareError = "not_customized" | "conflict" | "not_found" | "design_unavailable" | "unavailable";
export type GiftRedeemError = "sign_in" | "not_found" | "already_redeemed" | "own_gift" | "unavailable";
/** What the recipient's page receives: the frozen gift only — no owner, wallet or gift identifiers. */
export interface SharedGift {
  amount: number;
  greeting: GiftGreeting;
  front: { url: string; layout: GiftLayout } | null;
  back: { url: string; layout: GiftLayout } | null;
}

/** One purchased gift card of the signed-in owner. Its amount is fixed at purchase. */
export interface PurchasedGift {
  id: string;
  amount: number;
  status: GiftStatus;
  purchasedAt: string;
  /** Grows with every save; a save made from an older copy is refused. */
  revision: number;
  /** The front design with the text layout it had when it was chosen; null = the standard orange card. */
  design: GiftDesignPublic | null;
  /** The common reverse side as it was at purchase; null = the card's own reverse side. */
  back: { url: string; layout: GiftLayout } | null;
  greeting: GiftGreeting;
  editor: GiftEditorState;
  /** null until the gift is prepared for sending. */
  share: GiftShareState | null;
}

export type GiftPurchaseError = "insufficient_credits" | "design_unavailable" | "unavailable";
export type GiftSaveError = "conflict" | "not_found" | "design_unavailable" | "locked" | "unavailable";
