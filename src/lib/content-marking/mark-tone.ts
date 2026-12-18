// Black or white for the visible AI icon laid over a preview or a composed page (order 30.3).
// The icon itself is never changed: the official 50% disc, the same size and the same
// bottom-right place everywhere (see AiPreviewMark). Only its colour follows what is really
// under it: the pixels of the picture that lies beneath the icon are read and the colour with
// the higher contrast wins, by the same rule the marked file itself uses (pickIconTone).
// Order 32: the size, margin and corner follow the appearance saved in the administration
// (IconStyle), and everything that lies under the icon counts: the photo or background, a
// decoration, the text and a film. For several of them one colour is chosen that stays visible
// on every one (toneForLuminances), so the icon never changes colour while a film plays. When the
// background cannot be analysed the caller keeps its safe fallback.
// Browser only. Nothing here draws into a file or changes one.
import { DEFAULT_ICON_STYLE, iconGeometry, luminanceOf, pickIconTone, toneForLuminances, type IconStyle, type IconTone } from "./icon";

// One picture of the surface, top layers first.
export interface MarkLayer {
  // The picture. Empty = no picture: a flat colour, a film, or something that cannot be read.
  url: string;
  // A flat colour instead of a picture (text, a recoloured decoration), as CSS.
  colour?: string;
  // A film: a few of its frames are looked at, spread over its length.
  video?: string;
  // The layer does not hide what lies beneath it (text, a decoration with transparent parts).
  partial?: boolean;
  // Where the layer sits on the surface, in fractions of the surface's width and height.
  box: { x: number; y: number; w: number; h: number };
  // The picture fills its box ("cover") and may then be moved (in box sizes) and enlarged.
  shiftX?: number;
  shiftY?: number;
  zoom?: number;
}

export interface Box { x: number; y: number; w: number; h: number }

// The icon's place on a surface, in fractions of its width and height — exactly what
// AiPreviewMark draws (overlayMarkStyle): by default 2.5% from the right and bottom edges, 7% of
// the width and never under 28 px. `aspect` = width / height of the surface.
export function markBox(aspect: number, surfaceWidth?: number | null, style: IconStyle = DEFAULT_ICON_STYLE): Box {
  const shape = iconGeometry(style.kind).aspect;
  const size = style.sizePercent / 100;
  const w = Math.min((surfaceWidth && surfaceWidth > 0 ? Math.max(size, 28 / surfaceWidth) : size) * shape, 0.9);
  const h = Math.min((w / shape) * aspect, 0.5);
  const edge = style.marginPercent / 100;
  return { x: style.corner.endsWith("left") ? edge : 1 - edge - w, y: style.corner.startsWith("top") ? edge : 1 - edge - h, w, h };
}

// Where a block of text lies on a surface, for the icon's colour: centred at (x, y) percent,
// `width` percent wide, its height estimated from the number of lines the text takes.
export function textMarkLayer(text: string, design: { x: number; y: number; width: number; fontSize: number; color: string; background?: boolean; backgroundColor?: string }, aspect: number): MarkLayer | null {
  if (!text.trim() || !(design.width > 0) || !(design.fontSize > 0)) return null;
  const perLine = Math.max(1, Math.floor(design.width / (design.fontSize * 0.55)));
  const lines = text.split("\n").reduce((n, line) => n + Math.max(1, Math.ceil(line.length / perLine)), 0);
  const w = design.width / 100;
  const h = Math.min(1, (lines * design.fontSize * 1.25 * aspect) / 100 + (design.background ? 0.03 : 0));
  return {
    url: "", partial: !design.background, colour: design.background && design.backgroundColor ? design.backgroundColor : design.color,
    box: { x: design.x / 100 - w / 2, y: design.y / 100 - h / 2, w, h },
  };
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

// The average luminance of the part of a picture that is shown in `part`.
//   undefined — the picture cannot be read;  null — nothing visible there (fully transparent)
async function luminanceOfPicture(layer: MarkLayer, part: Box, aspect: number): Promise<number | null | undefined> {
  const picture = await loadPicture(layer.url);
  if (!picture) return undefined;
  try {
    const crop = sourceCrop(layer, part, aspect, picture.width, picture.height);
    if (!crop) return undefined;
    const ctx = picture.canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return undefined;
    const x = Math.min(picture.canvas.width - 1, Math.floor(crop.sx * picture.scale));
    const y = Math.min(picture.canvas.height - 1, Math.floor(crop.sy * picture.scale));
    const w = Math.max(1, Math.min(picture.canvas.width - x, Math.ceil(crop.sw * picture.scale)));
    const h = Math.max(1, Math.min(picture.canvas.height - y, Math.ceil(crop.sh * picture.scale)));
    return luminanceOf(ctx.getImageData(x, y, w, h).data);
  } catch {
    return undefined;
  }
}

// The luminance of a CSS colour; null when it is not a colour or is fully transparent.
export function colourLuminance(colour: string): number | null {
  try {
    if (typeof document === "undefined") return null;
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "rgba(0,0,0,0)";
    ctx.fillStyle = colour;
    ctx.fillRect(0, 0, 1, 1);
    return luminanceOf(ctx.getImageData(0, 0, 1, 1).data);
  } catch {
    return null;
  }
}

const waitFor = (target: EventTarget, event: string, ms: number): Promise<boolean> => new Promise((resolve) => {
  const done = (ok: boolean) => () => { clearTimeout(timer); target.removeEventListener(event, onEvent); target.removeEventListener("error", onError); resolve(ok); };
  const onEvent = done(true);
  const onError = done(false);
  const timer = setTimeout(done(false), ms);
  target.addEventListener(event, onEvent, { once: true });
  target.addEventListener("error", onError, { once: true });
});

// The luminance under the icon in a few frames spread over a film (10%, 30%, 50%, 70%, 90% of
// its length), read from a separate silent copy of the film so the one being watched is never
// touched. Null when the film or its pixels cannot be read. Looked at once per film and place.
const FRAME_POINTS = [0.1, 0.3, 0.5, 0.7, 0.9];
const films = new Map<string, Promise<number[] | null>>();
async function readFilm(url: string, layer: MarkLayer, part: Box, aspect: number): Promise<number[] | null> {
  if (typeof document === "undefined" || window.location.protocol === "file:") return null;
  const video = document.createElement("video");
  try {
    video.crossOrigin = "anonymous";
    video.muted = true;
    video.playsInline = true;
    video.preload = "metadata";
    const ready = waitFor(video, "loadedmetadata", 8000);
    video.src = url;
    if (!(await ready) || !Number.isFinite(video.duration) || !(video.duration > 0) || !(video.videoWidth > 0)) return null;
    const crop = sourceCrop(layer, part, aspect, video.videoWidth, video.videoHeight);
    if (!crop) return null;
    const canvas = document.createElement("canvas");
    canvas.width = 16;
    canvas.height = 16;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    const out: number[] = [];
    for (const point of FRAME_POINTS) {
      const seeked = waitFor(video, "seeked", 6000);
      video.currentTime = video.duration * point;
      if (!(await seeked)) continue;
      ctx.drawImage(video, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, 16, 16);
      const luminance = luminanceOf(ctx.getImageData(0, 0, 16, 16).data);
      if (luminance !== null) out.push(luminance);
    }
    return out.length > 0 ? out : null;
  } catch {
    // Pixels of a film from another address that does not permit reading: not analysable.
    return null;
  } finally {
    video.removeAttribute("src");
    video.load();
  }
}
function luminancesOfFilm(layer: MarkLayer, part: Box, aspect: number): Promise<number[] | null> {
  const url = layer.video ?? "";
  const key = `${url}|${[part.x, part.y, part.w, part.h].map((n) => n.toFixed(3)).join(",")}`;
  let pending = films.get(key);
  if (!pending) {
    if (films.size >= 30) films.clear();
    pending = readFilm(url, layer, part, aspect);
    films.set(key, pending);
    void pending.then((found) => { if (!found && films.get(key) === pending) films.delete(key); });
  }
  return pending;
}

// Black or white for the icon over these layers (top layers first).
//   "none" — nothing lies under the icon: the surface's own colour decides (surfaceTone)
//   null   — what lies there cannot be analysed: the caller keeps its safe fallback
// A fixed colour chosen in the administration is answered as it is, without reading anything.
export async function measureMarkTone(layers: readonly MarkLayer[], aspect: number, surfaceWidth?: number | null, style: IconStyle = DEFAULT_ICON_STYLE): Promise<IconTone | "none" | null> {
  if (style.tone !== "auto") return style.tone;
  const mark = markBox(aspect, surfaceWidth, style);
  const area = mark.w * mark.h;
  const samples: number[] = [];
  for (const layer of layers) {
    const part = overlap(layer.box, mark);
    if (!part || part.w * part.h < 0.05 * area) continue;
    // Whether this layer hides everything beneath the larger part of the icon.
    const covers = !layer.partial && part.w * part.h >= 0.5 * area;
    if (layer.colour) {
      const luminance = colourLuminance(layer.colour);
      if (luminance !== null) samples.push(luminance);
      else if (covers) return null;
    } else if (layer.video) {
      const frames = await luminancesOfFilm(layer, part, aspect);
      if (frames) samples.push(...frames);
      else if (covers) return null;
    } else if (layer.url) {
      const luminance = await luminanceOfPicture(layer, part, aspect);
      if (luminance === undefined) { if (covers) return null; continue; }
      // Fully transparent there: what is beneath shows through.
      if (luminance === null) continue;
      samples.push(luminance);
    } else if (covers) return null;
    else continue;
    if (covers) return toneForLuminances(samples);
  }
  // Nothing opaque under the icon: the surface's own colour is there too; the caller adds it.
  return samples.length === 0 ? "none" : toneForLuminances(samples);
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
