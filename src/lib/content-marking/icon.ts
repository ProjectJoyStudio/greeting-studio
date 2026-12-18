// Default visible AI disclosure: the European Commission's basic circular "AI" icon.
// Source: https://digital-strategy.ec.europa.eu/en/policies/eu-icons-labelling-ai-generated-content
// (SVG set downloaded 2026-12-18; the unchanged official files are in ./eu-icons). The path data below
// is copied from the official "black transparent" / "white transparent" files: the disc is 50% opaque,
// the letters stay solid. Do not redraw, recolour or restyle it.

const DISC = "M272.03,100.72c100.92,0,182.74,81.82,182.74,182.75s-81.82,182.74-182.74,182.74-182.75-81.82-182.75-182.74,81.82-182.75,182.75-182.75";
const LETTER_A = "M170.79,353.74c-1.08,0-2.05-.43-2.92-1.31-.88-.87-1.31-1.84-1.31-2.92,0-.67.07-1.27.2-1.81l47.34-129.32c.4-1.48,1.24-2.79,2.52-3.93,1.27-1.14,3.05-1.71,5.34-1.71h29.81c2.28,0,4.06.57,5.34,1.71,1.27,1.14,2.11,2.45,2.52,3.93l47.14,129.32c.27.54.4,1.14.4,1.81,0,1.08-.44,2.05-1.31,2.92s-1.91,1.31-3.12,1.31h-24.78c-2.01,0-3.52-.5-4.53-1.51-1.01-1.01-1.65-1.91-1.91-2.72l-7.86-20.55h-53.78l-7.65,20.55c-.27.81-.88,1.71-1.81,2.72-.94,1.01-2.55,1.51-4.83,1.51h-24.78ZM218.13,299.96h37.47l-18.93-53.18-18.53,53.18Z";
const LETTER_I = "M328.11,353.74c-1.48,0-2.69-.47-3.63-1.41-.94-.94-1.41-2.15-1.41-3.63v-130.93c0-1.48.47-2.68,1.41-3.63s2.15-1.41,3.63-1.41h26.99c1.48,0,2.68.47,3.63,1.41.94.94,1.41,2.15,1.41,3.63v130.93c0,1.48-.47,2.69-1.41,3.63-.94.94-2.15,1.41-3.63,1.41h-26.99Z";
// The disc's own box inside the official 566.93 artboard, so the drawn size is the visible size.
const BOX = "89.28 100.72 365.49 365.49";

// The official outlines and the disc's box, for engines that draw the icon into a picture.
export const EU_ICON = { disc: DISC, letters: [LETTER_A, LETTER_I], x: 89.28, y: 100.72, size: 365.49 } as const;

export type IconTone = "black" | "white";
export const VISIBLE_MARK_OPACITY = 0.5;

// The official 50% variant as a standalone SVG. `label` is the text read by assistive technology.
export function euAiIconSvg(tone: IconTone, label = "AI"): string {
  const disc = tone === "black" ? "#000" : "#fff";
  const letters = tone === "black" ? "#fff" : "#1d1d1b";
  const safe = label.replace(/[<>&"]/g, "");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${BOX}" role="img" aria-label="${safe}"><path fill="${disc}" fill-rule="evenodd" opacity="${VISIBLE_MARK_OPACITY}" d="${DISC}"/><path fill="${letters}" d="${LETTER_A}"/><path fill="${letters}" d="${LETTER_I}"/></svg>`;
}

export interface MarkPlacement {
  corner: "bottom-right";
  x: number;
  y: number;
  size: number;
}

// Bottom-right corner; compact but recognizable: 7% of the shorter side, never under 28 px
// (or a third of a very small picture) and never over 160 px.
export function visibleMarkPlacement(width: number, height: number): MarkPlacement {
  const short = Math.max(1, Math.min(width, height));
  const size = Math.max(1, Math.round(Math.min(Math.max(short * 0.07, 28), 160, short / 3)));
  const margin = Math.round(Math.max(short * 0.025, Math.min(6, short / 20)));
  return { corner: "bottom-right", x: Math.max(0, Math.round(width) - margin - size), y: Math.max(0, Math.round(height) - margin - size), size };
}

const linear = (c: number): number => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

// Black or white for the pixels under the icon (RGBA bytes of that area). The colour with the
// higher contrast against the average background wins; fully transparent pixels are skipped.
export function pickIconTone(rgba: ArrayLike<number>): IconTone {
  let sum = 0;
  let count = 0;
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const alpha = (rgba[i + 3] ?? 0) / 255;
    if (alpha === 0) continue;
    sum += alpha * (0.2126 * linear(rgba[i] ?? 0) + 0.7152 * linear(rgba[i + 1] ?? 0) + 0.0722 * linear(rgba[i + 2] ?? 0));
    count += alpha;
  }
  if (count === 0) return "black";
  const luminance = sum / count;
  // Contrast with black is (L + 0.05) / 0.05, with white 1.05 / (L + 0.05).
  return (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) ? "black" : "white";
}
