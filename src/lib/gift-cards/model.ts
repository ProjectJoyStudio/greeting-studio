// Gift card design library: what a design is, and how its text layers are
// laid over the background picture. Shared by the store and the admin page;
// nothing here touches the server.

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

export const GIFT_FONTS = ["display", "sans"] as const;
export const GIFT_ALIGNS = ["left", "center", "right"] as const;
export const GIFT_PLATES = ["none", "light", "dark"] as const;

export interface GiftLayer {
  /** Left edge, top edge and width of the text box, in percent of the card. */
  x: number; y: number; w: number;
  /** Letter height in percent of the card's width, so text scales with the card. */
  size: number;
  font: (typeof GIFT_FONTS)[number];
  color: string;
  align: (typeof GIFT_ALIGNS)[number];
  /** A soft backing under the text for pictures on which plain text is hard to read. */
  plate: (typeof GIFT_PLATES)[number];
}
export type GiftLayout = Record<GiftLayerId, GiftLayer>;

export const GIFT_SIZE_MIN = 2;
export const GIFT_SIZE_MAX = 16;

export const DEFAULT_GIFT_LAYOUT: GiftLayout = {
  brand: { x: 7, y: 8, w: 50, size: 4.5, font: "display", color: "#ffffff", align: "left", plate: "none" },
  title: { x: 7, y: 48, w: 86, size: 6.5, font: "display", color: "#ffffff", align: "left", plate: "none" },
  amount: { x: 7, y: 74, w: 86, size: 8, font: "display", color: "#ffffff", align: "left", plate: "none" },
  greeting: { x: 10, y: 14, w: 80, size: 5, font: "display", color: "#3b2a1a", align: "center", plate: "light" },
  description: { x: 8, y: 64, w: 84, size: 3.2, font: "sans", color: "#3b2a1a", align: "center", plate: "light" },
};

const num = (value: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof value === "number" ? value : Number.NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n * 10) / 10)) : fallback;
};
const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.find((v) => v === value) ?? fallback;

/** Any stored or submitted value becomes a complete, in-range layout; unknown parts take the standard value. */
export function readGiftLayout(value: unknown): GiftLayout {
  const source = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const out = {} as GiftLayout;
  for (const id of GIFT_LAYERS) {
    const base = DEFAULT_GIFT_LAYOUT[id];
    const raw = source[id] && typeof source[id] === "object" ? (source[id] as Record<string, unknown>) : {};
    const x = num(raw["x"], 0, 90, base.x);
    out[id] = {
      x, y: num(raw["y"], 0, 90, base.y),
      // A box never reaches past the right edge of the card.
      w: Math.min(num(raw["w"], 10, 100, base.w), 100 - x),
      size: num(raw["size"], GIFT_SIZE_MIN, GIFT_SIZE_MAX, base.size),
      font: pick(raw["font"], GIFT_FONTS, base.font),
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
  const room = Math.max(4, (100 - layer.y) * CARD_HEIGHT / 100 - 3);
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

/** True for a light text colour, which needs a dark outline to stay readable on a picture. */
export function isLightColor(hex: string): boolean {
  const n = Number.parseInt(hex.slice(1), 16);
  return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) > 150;
}

/** What a customer is offered: published designs only. */
export interface GiftDesignPublic { id: string; name: string; category: string; url: string; layout: GiftLayout }
export interface GiftDesignCatalog { defaultId: string | null; designs: GiftDesignPublic[] }
export const EMPTY_GIFT_CATALOG: GiftDesignCatalog = { defaultId: null, designs: [] };

export interface GiftDesignAdmin {
  id: string; name: string; category: string; url: string | null; layout: GiftLayout;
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
