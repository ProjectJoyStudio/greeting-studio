// Does the buyer's own greeting fit its area on the gift card? Answered by
// drawing the text off-screen with the area's real font, width and height —
// never by counting letters — and only once that font has really loaded.
// Browser only: call from effects or handlers.
import { useEffect, useState } from "react";
import { giftTextStyle } from "@/components/store/GiftCardFace";
import type { GiftLayer } from "@/lib/gift-cards/model";

export { GIFT_GREETING_MAX } from "@/components/store/gift-card-draft";
/** The smallest letter size a greeting may be reduced to: this share of the configured size… */
const MIN_SHARE = 0.55;
/**
 * …and never below this floor (cqw, percent of the card's width): about 10px
 * on the narrowest card the window shows on a phone (≈310px) and 14px on the
 * desktop card. One device-independent floor, so a greeting accepted on a
 * computer is just as readable on a phone.
 */
const MIN_SIZE = 3.2;
/** The card is measured 1000px wide (1cqw = 10px) and 625px high (8:5). */
const UNIT = 10;
const HEIGHT_UNIT = 6.25;
/** Room kept free, so rounding on a smaller real card never pushes a line out. */
const SAFETY = 0.97;
/** How long a font may take to arrive before the text is measured with what is there. */
const FONT_WAIT_MS = 4_000;

function probe(text: string, area: GiftLayer): { fits: (size: number) => boolean; font: string; remove: () => void } {
  const box = document.createElement("div");
  Object.assign(box.style, {
    position: "fixed", left: "-20000px", top: "0", visibility: "hidden", pointerEvents: "none",
    width: `${area.w * UNIT}px`, textAlign: area.align,
  });
  const span = document.createElement("span");
  const style = span.style as unknown as Record<string, string>;
  for (const [key, value] of Object.entries(giftTextStyle("greeting", area))) style[key] = String(value);
  Object.assign(span.style, { display: "inline-block", maxWidth: "100%", boxSizing: "border-box" });
  span.textContent = text;
  box.appendChild(span);
  document.body.appendChild(box);
  const limit = area.h * HEIGHT_UNIT * SAFETY;
  const computed = getComputedStyle(span);
  return {
    fits: (size) => {
      span.style.fontSize = `${size * UNIT}px`;
      return span.getBoundingClientRect().height <= limit && span.scrollWidth <= area.w * UNIT + 1;
    },
    // The exact face the card draws (style, weight, family), for the font loader.
    font: `${computed.fontStyle} ${computed.fontWeight} 40px ${computed.fontFamily}`,
    remove: () => box.remove(),
  };
}

/**
 * The letter size (cqw) at which the whole text fits the area: the configured
 * size, reduced only as far as stays readable. null = it cannot fit.
 */
export function measureGreetingFit(text: string, area: GiftLayer): number | null {
  const p = probe(text, area);
  try {
    const max = area.size;
    const min = Math.min(max, Math.max(MIN_SIZE, max * MIN_SHARE));
    if (p.fits(max)) return max;
    if (!p.fits(min)) return null;
    let lo = min;
    let hi = max;
    for (let i = 0; i < 8; i += 1) {
      const mid = (lo + hi) / 2;
      if (p.fits(mid)) lo = mid; else hi = mid;
    }
    return Math.floor(lo * 100) / 100;
  } finally {
    p.remove();
  }
}

/** Resolves once the faces this text needs in this area are loaded (or could not be loaded in time). */
async function fontReady(text: string, area: GiftLayer): Promise<void> {
  const fonts = typeof document !== "undefined" ? document.fonts : undefined;
  if (!fonts) return;
  const p = probe(text, area);
  const font = p.font;
  p.remove();
  try {
    if (fonts.check(font, text)) return;
  } catch { /* an unreadable font string: load() below decides */ }
  await Promise.race([
    fonts.load(font, text).then(() => undefined, () => undefined),
    new Promise<void>((resolve) => { setTimeout(resolve, FONT_WAIT_MS); }),
  ]);
}

/**
 * undefined = nothing to measure, or not measured yet; null = does not fit;
 * a number = the letter size to draw it with. The answer is given only after
 * the area's font has loaded, so a fallback font never decides it, and it is
 * taken again whenever the text, the font or the area changes, and when a
 * font finishes loading later.
 */
export function useGreetingFit(text: string, area: GiftLayer): number | null | undefined {
  const [fit, setFit] = useState<{ key: string; size: number | null } | undefined>(undefined);
  const key = `${text}\u0000${area.w}|${area.h}|${area.size}|${area.font}|${area.plate}|${area.align}`;
  useEffect(() => {
    if (!text) return;
    let cancelled = false;
    const run = () => {
      if (cancelled) return;
      try { setFit({ key, size: measureGreetingFit(text, area) }); } catch { /* keeps "not measured": nothing is accepted */ }
    };
    void fontReady(text, area).then(run, run);
    // A face that arrives later (another alphabet's fallback, a slow network) changes line breaks.
    const fonts = document.fonts;
    fonts?.addEventListener?.("loadingdone", run);
    return () => {
      cancelled = true;
      fonts?.removeEventListener?.("loadingdone", run);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return text && fit?.key === key ? fit.size : undefined;
}
