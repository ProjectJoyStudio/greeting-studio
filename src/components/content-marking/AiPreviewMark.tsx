// The visible AI disclosure over an editor preview. A preview shows the original working file,
// which is never marked (a marked file is never editing material), so the icon is laid over the
// picture here instead: the official European Commission icon, 50% variant, bottom-right — the
// same mark the released file carries. Shown only when the server says the item will carry it.
// Order 30.3: the icon is black or white by what is really under it (AiPageMark measures the
// picture beneath the icon); its disc, size and place are the same everywhere.
import { useEffect, useRef, useState, type Ref } from "react";
import { euAiIconSvg, pickIconTone, type IconTone } from "@/lib/content-marking/icon";
import { measureMarkTone, surfaceTone, type MarkLayer } from "@/lib/content-marking/mark-tone";

export function AiPreviewMark({ tone = "white", imgRef }: { tone?: IconTone; imgRef?: Ref<HTMLImageElement> }) {
  return (
    <img
      ref={imgRef}
      src={`data:image/svg+xml;utf8,${encodeURIComponent(euAiIconSvg(tone))}`}
      alt="AI"
      draggable={false}
      data-ai-mark={tone}
      className="pointer-events-none absolute select-none"
      style={{ right: "2.5%", bottom: "2.5%", width: "max(7%, 28px)", aspectRatio: "1 / 1" }}
    />
  );
}

const FULL = { x: 0, y: 0, w: 1, h: 1 } as const;

/**
 * The same icon, coloured by the actual background under it. It keeps its own state, so a
 * colour arriving later never re-renders the surface it lies on (a book page being turned).
 *   layers   — the pictures of the surface, top layers first; or
 *   src      — one picture that fills the whole surface
 *   stored   — a colour measured earlier and saved with the content (the offline book)
 *   fallback — used until the pixels are read, and when they cannot be read
 *   aspect   — width / height of the surface; read from the surface itself when left out
 */
export function AiPageMark({ layers, src, stored, fallback = "white", aspect }: {
  layers?: readonly MarkLayer[];
  src?: string | null;
  stored?: IconTone | null;
  fallback?: IconTone;
  aspect?: number;
}) {
  const mark = useRef<HTMLImageElement | null>(null);
  const [tone, setTone] = useState<IconTone | null>(null);
  const list: readonly MarkLayer[] = layers ?? (src ? [{ url: src, box: FULL }] : []);
  const key = JSON.stringify(list);
  useEffect(() => {
    let alive = true;
    const surface = mark.current?.offsetParent ?? mark.current?.parentElement ?? null;
    const width = surface instanceof HTMLElement ? surface.clientWidth : 0;
    const height = surface instanceof HTMLElement ? surface.clientHeight : 0;
    const shape = aspect ?? (width > 0 && height > 0 ? width / height : 1);
    void measureMarkTone(JSON.parse(key) as MarkLayer[], shape, width || null).then((measured) => {
      if (!alive) return;
      if (measured === "black" || measured === "white") setTone(measured);
      else if (measured === "none" && surface) setTone(surfaceTone(surface));
      else setTone(null);
    });
    return () => { alive = false; };
  }, [key, aspect]);
  return <AiPreviewMark imgRef={mark} tone={tone ?? stored ?? fallback} />;
}

/** Black or white for the bottom-right corner of a loaded picture; white when its pixels cannot be read. */
export function previewMarkTone(image: HTMLImageElement): IconTone {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 24;
    canvas.height = 24;
    const ctx = canvas.getContext("2d");
    if (!ctx || !image.naturalWidth || !image.naturalHeight) return "white";
    const w = image.naturalWidth * 0.12;
    const h = image.naturalHeight * 0.12;
    ctx.drawImage(image, image.naturalWidth - w, image.naturalHeight - h, w, h, 0, 0, 24, 24);
    return pickIconTone(ctx.getImageData(0, 0, 24, 24).data);
  } catch {
    return "white";
  }
}
