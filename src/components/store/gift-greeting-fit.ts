// Does the buyer's own greeting fit its area on the gift card? Answered by
// drawing the text off-screen with the area's real font, width and height —
// never by counting letters. Browser only: call from effects or handlers.
import { useEffect, useState } from "react";
import { giftTextStyle } from "@/components/store/GiftCardFace";
import type { GiftLayer } from "@/lib/gift-cards/model";

export const GIFT_GREETING_MAX = 600;
/** The smallest letter size a greeting may be reduced to: this share of the configured size, and never below the floor (cqw). */
const MIN_SHARE = 0.55;
const MIN_SIZE = 2.4;
/** The card is measured 1000px wide (1cqw = 10px) and 625px high (8:5). */
const UNIT = 10;
const HEIGHT_UNIT = 6.25;
/** Room kept free, so rounding on a smaller real card never pushes a line out. */
const SAFETY = 0.97;

function probe(text: string, area: GiftLayer): { fits: (size: number) => boolean; family: string; remove: () => void } {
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
  return {
    fits: (size) => {
      span.style.fontSize = `${size * UNIT}px`;
      return span.getBoundingClientRect().height <= limit && span.scrollWidth <= area.w * UNIT + 1;
    },
    family: getComputedStyle(span).fontFamily,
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

/**
 * undefined = nothing to measure, or not measured yet; null = does not fit;
 * a number = the letter size to draw it with. Measured again once the area's
 * font has really loaded, so a fallback font never decides the answer.
 */
export function useGreetingFit(text: string, area: GiftLayer): number | null | undefined {
  const [fit, setFit] = useState<{ key: string; size: number | null } | undefined>(undefined);
  const key = `${text}\u0000${area.w}|${area.h}|${area.size}|${area.font}|${area.plate}|${area.align}`;
  useEffect(() => {
    if (!text) return;
    let cancelled = false;
    const run = () => { if (!cancelled) setFit({ key, size: measureGreetingFit(text, area) }); };
    run();
    try {
      const p = probe(text, area);
      const family = p.family;
      p.remove();
      void document.fonts.load(`40px ${family}`, text).then(run, () => undefined);
    } catch { /* the first measurement stands */ }
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return text && fit?.key === key ? fit.size : undefined;
}
