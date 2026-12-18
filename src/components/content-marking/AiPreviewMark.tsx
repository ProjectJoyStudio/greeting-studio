// The visible AI disclosure over an editor preview. A preview shows the original working file,
// which is never marked (a marked file is never editing material), so the icon is laid over the
// picture here instead: the official European Commission icon in the appearance saved in the
// administration (by default the 50% variant, bottom-right) — the same mark the released file
// carries. Shown only when the server says the item will carry it.
// Order 30.3: the icon is black or white by what is really under it (AiPageMark measures it).
// Order 32: `style` is the saved appearance for this item (variant, size, margin, corner, fixed
// or automatic colour); photos, decorations, text and films under the icon all count, and when
// they cannot be analysed the safe colour is used.
import { useEffect, useRef, useState, type CSSProperties, type Ref } from "react";
import { DEFAULT_ICON_STYLE, SAFE_ICON_TONE, euAiIconSvg, luminanceOf, overlayMarkStyle, toneForLuminances, visibleMarkPlacement, type IconStyle, type IconTone } from "@/lib/content-marking/icon";
import { measureMarkTone, surfaceTone, type MarkLayer } from "@/lib/content-marking/mark-tone";

export function AiPreviewMark({ tone = SAFE_ICON_TONE, imgRef, style = DEFAULT_ICON_STYLE }: { tone?: IconTone; imgRef?: Ref<HTMLImageElement>; style?: IconStyle }) {
  const shown = style.tone === "auto" ? tone : style.tone;
  return (
    <img
      ref={imgRef}
      src={`data:image/svg+xml;utf8,${encodeURIComponent(euAiIconSvg(shown, "AI", style))}`}
      alt="AI"
      draggable={false}
      data-ai-mark={shown}
      className="pointer-events-none absolute select-none"
      style={overlayMarkStyle(style) as CSSProperties}
    />
  );
}

const FULL = { x: 0, y: 0, w: 1, h: 1 } as const;

/**
 * The same icon, coloured by the actual background under it. It keeps its own state, so a
 * colour arriving later never re-renders the surface it lies on (a book page being turned).
 *   layers   — what lies on the surface, top layers first; or
 *   src      — one picture that fills the whole surface
 *   stored   — a colour measured earlier and saved with the content (the offline book)
 *   fallback — used until the background is analysed, and when it cannot be
 *   aspect   — width / height of the surface; read from the surface itself when left out
 *   style    — the appearance saved in the administration
 */
export function AiPageMark({ layers, src, stored, fallback = SAFE_ICON_TONE, aspect, style = DEFAULT_ICON_STYLE }: {
  layers?: readonly MarkLayer[];
  src?: string | null;
  stored?: IconTone | null;
  fallback?: IconTone;
  aspect?: number;
  style?: IconStyle;
}) {
  const mark = useRef<HTMLImageElement | null>(null);
  const [tone, setTone] = useState<IconTone | null>(null);
  const list: readonly MarkLayer[] = layers ?? (src ? [{ url: src, box: FULL }] : []);
  const key = JSON.stringify(list);
  const look = JSON.stringify(style);
  useEffect(() => {
    let alive = true;
    const drawn = JSON.parse(look) as IconStyle;
    if (drawn.tone !== "auto") { setTone(null); return; }
    const surface = mark.current?.offsetParent ?? mark.current?.parentElement ?? null;
    const width = surface instanceof HTMLElement ? surface.clientWidth : 0;
    const height = surface instanceof HTMLElement ? surface.clientHeight : 0;
    const shape = aspect ?? (width > 0 && height > 0 ? width / height : 1);
    void measureMarkTone(JSON.parse(key) as MarkLayer[], shape, width || null, drawn).then((measured) => {
      if (!alive) return;
      if (measured === "black" || measured === "white") setTone(measured);
      else if (measured === "none" && surface) setTone(surfaceTone(surface));
      else setTone(null);
    });
    return () => { alive = false; };
  }, [key, aspect, look]);
  return <AiPreviewMark imgRef={mark} tone={tone ?? stored ?? fallback} style={style} />;
}

/**
 * Black or white for the place of the icon on a loaded picture; the safe colour when its pixels
 * cannot be read. `over` = luminances of what lies over the picture there (text).
 */
export function previewMarkTone(image: HTMLImageElement, style: IconStyle = DEFAULT_ICON_STYLE, over: readonly number[] = []): IconTone {
  if (style.tone !== "auto") return style.tone;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 24;
    canvas.height = 24;
    const ctx = canvas.getContext("2d");
    if (!ctx || !image.naturalWidth || !image.naturalHeight) return SAFE_ICON_TONE;
    const box = visibleMarkPlacement(image.naturalWidth, image.naturalHeight, style);
    ctx.drawImage(image, box.x, box.y, box.width, box.height, 0, 0, 24, 24);
    const luminance = luminanceOf(ctx.getImageData(0, 0, 24, 24).data);
    return luminance === null ? SAFE_ICON_TONE : toneForLuminances([luminance, ...over]);
  } catch {
    return SAFE_ICON_TONE;
  }
}
