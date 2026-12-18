// Black or white for the visible AI icon laid over a preview or a composed page (order 30.3).
// The icon itself is never changed: the official 50% disc, the same size and the same
// bottom-right place everywhere (see AiPreviewMark). Only its colour follows what is really
// under it: the pixels of the picture that lies beneath the icon are read and the colour with
// the higher contrast wins, by the same rule the marked file itself uses (pickIconTone).
// Browser only. Nothing here draws into a file or changes one.
import { pickIconTone, type IconTone } from "./icon";

// One picture of the surface, top layers first.
export interface MarkLayer {
  // The picture. Empty = something whose pixels cannot be read lies here (a video window).
  url: string;
  // Where the layer sits on the surface, in fractions of the surface's width and height.
  box: { x: number; y: number; w: number; h: number };
  // The picture fills its box ("cover") and may then be moved (in box sizes) and enlarged.
  shiftX?: number;
  shiftY?: number;
  zoom?: number;
}

export interface Box { x: number; y: number; w: number; h: number }

// The icon's place on a surface, in fractions of its width and height: 2.5% from the right and
// bottom edges, 7% of the width and never under 28 px — exactly what AiPreviewMark draws.
// `aspect` = width / height of the surface.
export function markBox(aspect: number, surfaceWidth?: number | null): Box {
  const w = Math.min(surfaceWidth && surfaceWidth > 0 ? Math.max(0.07, 28 / surfaceWidth) : 0.07, 0.5);
  const h = Math.min(w * aspect, 0.5);
  return { x: 1 - 0.025 - w, y: 1 - 0.025 - h, w, h };
}

const overlap = (a: Box, b: Box): Box | null => {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.w, b.x + b.w) - x;
  const h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
};

// The topmost layer that lies under at least half of the icon, with the part of the icon it covers.
export function layerUnderMark(layers: readonly MarkLayer[], mark: Box): { layer: MarkLayer; part: Box } | null {
  for (const layer of layers) {
    const part = overlap(layer.box, mark);
    if (part && part.w * part.h >= 0.5 * mark.w * mark.h) return { layer, part };
  }
  return null;
}

// The part of the picture's own pixels that is shown in `part` of the surface.
export function sourceCrop(layer: MarkLayer, part: Box, aspect: number, imageWidth: number, imageHeight: number): { sx: number; sy: number; sw: number; sh: number } | null {
  if (!(imageWidth > 0 && imageHeight > 0)) return null;
  // Lengths in units of the surface height: the surface is `aspect` wide and 1 high.
  const bw = layer.box.w * aspect;
  const bh = layer.box.h;
  if (!(bw > 0 && bh > 0)) return null;
  const k = Math.max(bw / imageWidth, bh / imageHeight);
  const zoom = layer.zoom && layer.zoom > 0 ? layer.zoom : 1;
  const cx = (layer.box.x + layer.box.w / 2) * aspect + (layer.shiftX ?? 0) * bw;
  const cy = layer.box.y + layer.box.h / 2 + (layer.shiftY ?? 0) * bh;
  const toImage = (px: number, py: number): [number, number] => [
    ((px * aspect - cx) / zoom) / k + imageWidth / 2,
    ((py - cy) / zoom) / k + imageHeight / 2,
  ];
  const [x0, y0] = toImage(part.x, part.y);
  const [x1, y1] = toImage(part.x + part.w, part.y + part.h);
  const sx = Math.max(0, Math.min(x0, imageWidth));
  const sy = Math.max(0, Math.min(y0, imageHeight));
  const sw = Math.max(0, Math.min(x1, imageWidth)) - sx;
  const sh = Math.max(0, Math.min(y1, imageHeight)) - sy;
  return sw >= 1 && sh >= 1 ? { sx, sy, sw, sh } : null;
}

// A picture whose pixels may be read, kept as a small copy (at most 256 px) so a picture used on
// many pages, or looked at again while it is being moved in the editor, is downloaded once.
// A page opened from a local folder (the offline book) cannot read its pictures at all; there
// the colour saved with the package is used.
interface SmallPicture { canvas: HTMLCanvasElement; width: number; height: number; scale: number }
const SMALL = 256;
const pictures = new Map<string, Promise<SmallPicture | null>>();

async function readPicture(url: string): Promise<SmallPicture | null> {
  if (typeof window === "undefined" || typeof createImageBitmap !== "function") return null;
  const local = /^(data|blob):/i.test(url);
  if (!local && window.location.protocol === "file:") return null;
  try {
    const response = await fetch(url, local ? {} : { mode: "cors", credentials: "omit" });
    if (!response.ok) return null;
    const bitmap = await createImageBitmap(await response.blob());
    try {
      if (!(bitmap.width > 0 && bitmap.height > 0)) return null;
      const scale = Math.min(1, SMALL / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      return { canvas, width: bitmap.width, height: bitmap.height, scale };
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
}

function loadPicture(url: string): Promise<SmallPicture | null> {
  let pending = pictures.get(url);
  if (!pending) {
    if (pictures.size >= 60) pictures.clear();
    pending = readPicture(url);
    pictures.set(url, pending);
    // A picture that could not be read is asked again next time (a short network failure).
    void pending.then((picture) => { if (!picture && pictures.get(url) === pending) pictures.delete(url); });
  }
  return pending;
}

async function toneOfPicture(layer: MarkLayer, part: Box, aspect: number): Promise<IconTone | null> {
  const picture = await loadPicture(layer.url);
  if (!picture) return null;
  try {
    const crop = sourceCrop(layer, part, aspect, picture.width, picture.height);
    if (!crop) return null;
    const ctx = picture.canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    const x = Math.min(picture.canvas.width - 1, Math.floor(crop.sx * picture.scale));
    const y = Math.min(picture.canvas.height - 1, Math.floor(crop.sy * picture.scale));
    const w = Math.max(1, Math.min(picture.canvas.width - x, Math.ceil(crop.sw * picture.scale)));
    const h = Math.max(1, Math.min(picture.canvas.height - y, Math.ceil(crop.sh * picture.scale)));
    const pixels = ctx.getImageData(x, y, w, h).data;
    // A fully transparent picture shows what is behind it, which is not known here.
    let visible = false;
    for (let i = 3; i < pixels.length; i += 4) if ((pixels[i] ?? 0) > 0) { visible = true; break; }
    return visible ? pickIconTone(pixels) : null;
  } catch {
    return null;
  }
}

// Black or white for the icon over these layers.
//   "none" — no picture lies under the icon: the surface's own colour decides (surfaceTone)
//   null   — a picture lies there but its pixels cannot be read: the caller keeps its fallback
export async function measureMarkTone(layers: readonly MarkLayer[], aspect: number, surfaceWidth?: number | null): Promise<IconTone | "none" | null> {
  const under = layerUnderMark(layers, markBox(aspect, surfaceWidth));
  if (!under) return "none";
  if (!under.layer.url) return null;
  return toneOfPicture(under.layer, under.part, aspect);
}

// Black or white for the colour an element itself is painted with; null when it has none.
export function surfaceTone(element: Element): IconTone | null {
  try {
    const colour = getComputedStyle(element).backgroundColor;
    if (!colour) return null;
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = colour;
    ctx.fillRect(0, 0, 1, 1);
    const pixel = ctx.getImageData(0, 0, 1, 1).data;
    return (pixel[3] ?? 0) > 0 ? pickIconTone(pixel) : null;
  } catch {
    return null;
  }
}
