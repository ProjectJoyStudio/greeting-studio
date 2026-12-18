// The visible AI disclosure: the European Commission's official AI icons.
// Source: https://digital-strategy.ec.europa.eu/en/policies/eu-icons-labelling-ai-generated-content
// (SVG set downloaded 2026-12-18; the unchanged official files are in ./eu-icons, their outlines in
// icon-art.ts). Default: the basic circular "AI" icon, 50% disc, bottom-right, 7% of the shorter
// side, black or white by contrast. Order 32: the administration may choose, inside fixed limits,
// the official solid variant, the official "AI generated" / "AI modified" icons, the size, margin
// and corner, and a fixed colour instead of automatic contrast (IconStyle). Nothing else changes:
// the outlines are never redrawn, recoloured or restyled, and every place that shows or draws the
// icon (marked files, previews, book pages, the offline book) uses this one description.
import { AI_ART, AI_GENERATED_ART, AI_MODIFIED_ART, type IconArt } from "./icon-art";

export type IconTone = "black" | "white";
export type IconKind = "ai" | "ai-generated" | "ai-modified";
export const ICON_CORNERS = ["bottom-right", "bottom-left", "top-right", "top-left"] as const;
export type IconCorner = (typeof ICON_CORNERS)[number];

export interface IconStyle {
  kind: IconKind;
  // The official solid disc instead of the official 50% disc.
  solid: boolean;
  // Height of the icon in percent of the shorter side of the picture.
  sizePercent: number;
  // Distance from the edges in percent of the shorter side.
  marginPercent: number;
  corner: IconCorner;
  // "auto" = black or white from what is really under the icon.
  tone: "auto" | IconTone;
}
export const ICON_LIMITS = { size: { min: 5, max: 12 }, margin: { min: 1.5, max: 6 } } as const;
export const DEFAULT_ICON_STYLE: IconStyle = { kind: "ai", solid: false, sizePercent: 7, marginPercent: 2.5, corner: "bottom-right", tone: "auto" };
export const VISIBLE_MARK_OPACITY = 0.5;
export const iconOpacity = (style: IconStyle = DEFAULT_ICON_STYLE): number => (style.solid ? 1 : VISIBLE_MARK_OPACITY);
// The colour used when the background cannot be analysed: the black disc with white letters stays
// readable on light and on dark pictures alike.
export const SAFE_ICON_TONE: IconTone = "black";

const clamp = (value: unknown, min: number, max: number, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

// A style that arrives as data (a server answer, a saved package, a worker request): anything
// outside the permitted values falls back to the default, so the icon always stays readable.
export function safeIconStyle(value: unknown): IconStyle {
  const v = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const d = DEFAULT_ICON_STYLE;
  return {
    kind: v["kind"] === "ai-generated" || v["kind"] === "ai-modified" ? v["kind"] : "ai",
    solid: v["solid"] === true,
    sizePercent: clamp(v["sizePercent"], ICON_LIMITS.size.min, ICON_LIMITS.size.max, d.sizePercent),
    marginPercent: clamp(v["marginPercent"], ICON_LIMITS.margin.min, ICON_LIMITS.margin.max, d.marginPercent),
    corner: ICON_CORNERS.find((c) => c === v["corner"]) ?? d.corner,
    tone: v["tone"] === "black" || v["tone"] === "white" ? v["tone"] : "auto",
  };
}

// ---- The official outlines ---------------------------------------------------------------------

const STEPS = 20;
// An SVG path as polygons (absolute and relative M, L, H, V, C, S, Z).
export function flattenPath(d: string): number[][] {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)/g) ?? [];
  const polys: number[][] = [];
  let poly: number[] = [];
  let i = 0, cmd = "", prev = "";
  let x = 0, y = 0, sx = 0, sy = 0, cx = 0, cy = 0;
  const isNum = (): boolean => i < tokens.length && !/^[a-zA-Z]$/.test(tokens[i] ?? "");
  const num = (): number => {
    if (!isNum()) throw new Error("icon_path");
    return Number(tokens[i++]);
  };
  const close = (): void => { if (poly.length >= 6) polys.push(poly); poly = []; };
  while (i < tokens.length) {
    if (!isNum()) cmd = tokens[i++] ?? "";
    else if (cmd === "M") cmd = "L";
    else if (cmd === "m") cmd = "l";
    const kind = cmd.toUpperCase();
    const rel = cmd !== kind;
    const ox = rel ? x : 0, oy = rel ? y : 0;
    if (kind !== "M" && kind !== "Z" && poly.length === 0) poly.push(x, y);
    if (kind === "M") { close(); x = ox + num(); y = oy + num(); sx = x; sy = y; poly.push(x, y); }
    else if (kind === "L") { x = ox + num(); y = oy + num(); poly.push(x, y); }
    else if (kind === "H") { x = ox + num(); poly.push(x, y); }
    else if (kind === "V") { y = oy + num(); poly.push(x, y); }
    else if (kind === "C" || kind === "S") {
      let x1: number, y1: number;
      if (kind === "C") { x1 = ox + num(); y1 = oy + num(); }
      else { const smooth = prev === "C" || prev === "S"; x1 = smooth ? 2 * x - cx : x; y1 = smooth ? 2 * y - cy : y; }
      const x2 = ox + num(), y2 = oy + num(), x3 = ox + num(), y3 = oy + num();
      for (let k = 1; k <= STEPS; k++) {
        const t = k / STEPS, u = 1 - t;
        poly.push(u * u * u * x + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, u * u * u * y + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3);
      }
      cx = x2; cy = y2; x = x3; y = y3;
    } else if (kind === "Z") {
      if (isNum()) throw new Error("icon_path");
      x = sx; y = sy; close();
    } else throw new Error("icon_path");
    prev = kind;
  }
  close();
  return polys;
}

const ART: Record<IconKind, IconArt> = { ai: AI_ART, "ai-generated": AI_GENERATED_ART, "ai-modified": AI_MODIFIED_ART };

export interface IconGeometry {
  art: IconArt;
  // The box of the disc or pill inside the official artboard, so the drawn size is the visible size.
  x: number;
  y: number;
  width: number;
  height: number;
  // width / height.
  aspect: number;
}
const geometries = new Map<IconKind, IconGeometry>();
export function iconGeometry(kind: IconKind = "ai"): IconGeometry {
  const known = geometries.get(kind);
  if (known) return known;
  const art = ART[kind];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const poly of flattenPath(art.backdrop)) {
    for (let i = 0; i + 1 < poly.length; i += 2) {
      const px = poly[i] ?? 0, py = poly[i + 1] ?? 0;
      if (px < x0) x0 = px;
      if (px > x1) x1 = px;
      if (py < y0) y0 = py;
      if (py > y1) y1 = py;
    }
  }
  const round = (n: number): number => Math.round(n * 100) / 100;
  const geometry: IconGeometry = { art, x: round(x0), y: round(y0), width: round(x1 - x0), height: round(y1 - y0), aspect: (x1 - x0) / (y1 - y0) };
  geometries.set(kind, geometry);
  return geometry;
}

// The official outlines and the disc's box of the basic icon (kept for existing callers).
export const EU_ICON = { disc: AI_ART.backdrop, letters: AI_ART.glyphs, x: 89.28, y: 100.72, size: 365.49 } as const;

// The official icon as a standalone SVG. `label` is the text read by assistive technology.
export function euAiIconSvg(tone: IconTone, label = "AI", style: IconStyle = DEFAULT_ICON_STYLE): string {
  const g = iconGeometry(style.kind);
  const disc = tone === "black" ? "#000" : "#fff";
  const letters = tone === "black" ? "#fff" : "#1d1d1b";
  const safe = label.replace(/[<>&"]/g, "");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${g.x} ${g.y} ${g.width} ${g.height}" role="img" aria-label="${safe}"><path fill="${disc}" fill-rule="evenodd" opacity="${iconOpacity(style)}" d="${g.art.backdrop}"/>${g.art.glyphs.map((d) => `<path fill="${letters}" d="${d}"/>`).join("")}</svg>`;
}

export interface MarkPlacement {
  corner: IconCorner;
  x: number;
  y: number;
  // The icon's height (for the circular icon also its width).
  size: number;
  width: number;
  height: number;
}

// Where the icon goes in a picture of this size. Compact but recognizable: the chosen share of the
// shorter side (default 7%), never under 28 px (or a third of a very small picture) and never
// over 160 px at the default size; the wide official icons are narrowed to fit the picture.
export function visibleMarkPlacement(width: number, height: number, style: IconStyle = DEFAULT_ICON_STYLE): MarkPlacement {
  const short = Math.max(1, Math.min(width, height));
  const aspect = iconGeometry(style.kind).aspect;
  const cap = (160 * style.sizePercent) / DEFAULT_ICON_STYLE.sizePercent;
  let size = Math.max(1, Math.round(Math.min(Math.max((short * style.sizePercent) / 100, 28), cap, short / 3)));
  const margin = Math.round(Math.max((short * style.marginPercent) / 100, Math.min(6, short / 20)));
  const room = Math.max(1, Math.round(width) - 2 * margin);
  if (size * aspect > room) size = Math.max(1, Math.floor(room / aspect));
  const w = Math.max(1, Math.round(size * aspect));
  const left = style.corner.endsWith("left");
  const top = style.corner.startsWith("top");
  return {
    corner: style.corner,
    x: left ? Math.min(margin, Math.max(0, Math.round(width) - w)) : Math.max(0, Math.round(width) - margin - w),
    y: top ? Math.min(margin, Math.max(0, Math.round(height) - size)) : Math.max(0, Math.round(height) - margin - size),
    size, width: w, height: size,
  };
}

// The same place for an icon laid over a surface by the browser (CSS percentages of the surface).
export function overlayMarkStyle(style: IconStyle = DEFAULT_ICON_STYLE): Record<string, string> {
  const aspect = iconGeometry(style.kind).aspect;
  const edge = `${style.marginPercent}%`;
  return {
    [style.corner.endsWith("left") ? "left" : "right"]: edge,
    [style.corner.startsWith("top") ? "top" : "bottom"]: edge,
    width: `max(${Math.round(style.sizePercent * aspect * 100) / 100}%, ${Math.round(28 * aspect)}px)`,
    maxWidth: "90%",
    aspectRatio: `${Math.round(aspect * 1000) / 1000} / 1`,
  };
}

const linear = (c: number): number => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

// The average relative luminance (0..1) of RGBA bytes; fully transparent pixels are skipped.
// Null when nothing visible is there.
export function luminanceOf(rgba: ArrayLike<number>): number | null {
  let sum = 0;
  let count = 0;
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const alpha = (rgba[i + 3] ?? 0) / 255;
    if (alpha === 0) continue;
    sum += alpha * (0.2126 * linear(rgba[i] ?? 0) + 0.7152 * linear(rgba[i + 1] ?? 0) + 0.0722 * linear(rgba[i + 2] ?? 0));
    count += alpha;
  }
  return count === 0 ? null : sum / count;
}

// One colour for several backgrounds (the frames of a film, a photo with text and a decoration
// over it): the colour whose WORST contrast among them is the higher one, so the icon stays
// visible on every one of them and never changes colour while a film plays.
// Contrast with black is (L + 0.05) / 0.05, with white 1.05 / (L + 0.05).
export function toneForLuminances(luminances: readonly number[]): IconTone {
  if (luminances.length === 0) return SAFE_ICON_TONE;
  let black = Infinity, white = Infinity;
  for (const l of luminances) {
    black = Math.min(black, (l + 0.05) / 0.05);
    white = Math.min(white, 1.05 / (l + 0.05));
  }
  return black >= white ? "black" : "white";
}

// Black or white for the pixels under the icon (RGBA bytes of that area).
export function pickIconTone(rgba: ArrayLike<number>): IconTone {
  const luminance = luminanceOf(rgba);
  return luminance === null ? SAFE_ICON_TONE : toneForLuminances([luminance]);
}

// ---- The appearance saved in the administration, as every place that shows the icon gets it ------

export interface MarkLook {
  solid: boolean;
  // The official "AI generated" / "AI modified" icons by origin instead of the basic "AI" icon.
  specific: boolean;
  sizePercent: number;
  marginPercent: number;
  corner: IconCorner;
  tone: "auto" | IconTone;
  // The version of the saved appearance (0 = never saved, the built-in default).
  version: number;
}
export const DEFAULT_MARK_LOOK: MarkLook = { solid: false, specific: false, sizePercent: 7, marginPercent: 2.5, corner: "bottom-right", tone: "auto", version: 0 };

export function safeMarkLook(value: unknown): MarkLook {
  const v = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const style = safeIconStyle(v);
  const version = typeof v["version"] === "number" && Number.isInteger(v["version"]) && v["version"] >= 0 ? v["version"] : 0;
  return { solid: style.solid, specific: v["specific"] === true, sizePercent: style.sizePercent, marginPercent: style.marginPercent, corner: style.corner, tone: style.tone, version };
}

// The icon for one item. The specific official icons are used only where the origin is exactly
// "generated" or "modified"; mixed or uncertain content, and a composed page, carry the basic icon.
export function iconStyleFor(look: MarkLook | null | undefined, disclosure?: "generated" | "modified" | "general" | null): IconStyle {
  const l = look ?? DEFAULT_MARK_LOOK;
  const kind: IconKind = l.specific && disclosure === "generated" ? "ai-generated" : l.specific && disclosure === "modified" ? "ai-modified" : "ai";
  return { kind, solid: l.solid, sizePercent: l.sizePercent, marginPercent: l.marginPercent, corner: l.corner, tone: l.tone };
}
