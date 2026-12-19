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
// Order 32.1: text is measured line by line in its real font instead of estimated from its
// length; a decoration is looked at in its real shape, size and turn, and counts only for the
// part of the icon its visible pixels really cover; a film is looked at in more frames, each in
// four parts, and a video window that only ever shows its opening picture is judged by that one.
// Browser only. Nothing here draws into a file or changes one.
import { DEFAULT_ICON_STYLE, iconGeometry, luminanceOf, pickIconTone, toneForLuminances, type IconStyle, type IconTone } from "./icon";

// One picture of the surface, top layers first.
export interface MarkLayer {
  // The picture. Empty = no picture: a flat colour, a film, or something that cannot be read.
  url: string;
  // A flat colour instead of a picture (text, a recoloured decoration), as CSS.
  colour?: string;
  // A film: frames spread over its length are looked at, each in four parts.
  video?: string;
  // The film is shown here only as its opening picture (a video window that plays elsewhere).
  still?: boolean;
  // A picture of the film (the picture it was made from), used when its frames cannot be read.
  poster?: string;
  // A picture laid on the surface in its own proportions: the box gives its centre and width,
  // its height follows the picture (a decoration).
  natural?: boolean;
  // The picture is turned around its centre, in degrees.
  turn?: number;
  // The picture only gives the shape; it is painted in this one colour (a recoloured decoration).
  tint?: string;
  // How opaque a flat colour is, 0..1 (the plate behind a text). Left out = fully opaque.
  strength?: number;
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

// How much of the icon a see-through layer (a line of text, the edge of a decoration, a
// translucent plate) must lie under before it counts for the icon's colour. Less than this does
// not change how readable the icon is, and would otherwise decide the colour by a sliver.
export const PARTIAL_SHARE = 0.15;

export interface TextLook {
  x: number; y: number; width: number; fontSize: number; color: string;
  fontFamily?: string; align?: "left" | "center" | "right";
  background?: boolean; backgroundColor?: string; backgroundOpacity?: number;
}

let ruler: CanvasRenderingContext2D | null | undefined;
function textRuler(): CanvasRenderingContext2D | null {
  if (ruler !== undefined) return ruler;
  try {
    ruler = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  } catch {
    ruler = null;
  }
  return ruler;
}

// The lines a text really takes inside `inner` pixels, as the page lays it out (line breaks are
// kept, long lines wrap at spaces, a word longer than the line is broken), with each line's width.
function wrapLines(text: string, inner: number, fontPx: number, family: string | undefined): number[] {
  const ctx = textRuler();
  if (ctx) ctx.font = `${fontPx}px ${family || "sans-serif"}`;
  // Without a canvas (on the server) the width is estimated from the number of characters.
  const measure = (value: string): number => (ctx ? ctx.measureText(value).width : value.length * fontPx * 0.55);
  const widths: number[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    const end = (): void => { widths.push(measure(line.trimEnd())); line = ""; };
    for (const piece of paragraph.split(/(\s+)/)) {
      if (!piece) continue;
      if (measure(line + piece) <= inner) { line += piece; continue; }
      // A space that no longer fits ends the line.
      if (/^\s+$/.test(piece)) { end(); continue; }
      if (line.trim() !== "") end();
      if (measure(piece) <= inner) { line = piece; continue; }
      // One word wider than the line: broken character by character.
      for (const char of piece) {
        if (line && measure(line + char) > inner) end();
        line += char;
      }
    }
    end();
    if (widths.length > 200) break;
  }
  return widths;
}

// Where a block of text really lies on a surface, top layers first: one layer per line of
// letters (in the text colour) and, when the text has a plate behind it, the plate. The text is
// centred at (x, y) percent, `width` percent wide, its font size in percent of the surface width,
// exactly as the pages draw it. `aspect` = width / height of the surface.
export function textMarkLayers(text: string, design: TextLook, aspect: number): MarkLayer[] {
  if (!text.trim() || !(design.width > 0) || !(design.fontSize > 0) || !(aspect > 0)) return [];
  const W = 1000;
  const H = W / aspect;
  const fontPx = (design.fontSize / 100) * W;
  const lineHeight = fontPx * 1.25;
  const padX = design.background ? 0.8 * fontPx : 0;
  const padY = design.background ? 0.6 * fontPx : 0;
  const boxW = (design.width / 100) * W;
  const inner = Math.max(1, boxW - 2 * padX);
  const widths = wrapLines(text, inner, fontPx, design.fontFamily);
  const boxH = widths.length * lineHeight + 2 * padY;
  const left = (design.x / 100) * W - boxW / 2;
  const top = (design.y / 100) * H - boxH / 2;
  const layers: MarkLayer[] = [];
  widths.forEach((width, index) => {
    if (!(width > 0)) return;
    const w = Math.min(width, inner);
    const x = left + padX + (design.align === "left" ? 0 : design.align === "right" ? inner - w : (inner - w) / 2);
    // The letters fill about the font size in the middle of their line.
    const y = top + padY + index * lineHeight + (lineHeight - fontPx) / 2;
    layers.push({ url: "", colour: design.color, partial: true, box: { x: x / W, y: y / H, w: w / W, h: fontPx / H } });
  });
  if (design.background && design.backgroundColor) {
    const strength = typeof design.backgroundOpacity === "number" ? Math.min(1, Math.max(0, design.backgroundOpacity)) : 1;
    layers.push({ url: "", colour: design.backgroundColor, strength, partial: strength < 0.95, box: { x: left / W, y: top / H, w: boxW / W, h: boxH / H } });
  }
  return layers;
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
    const blob = await response.blob();
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(blob);
    } catch {
      // A drawing (SVG decoration) that cannot be opened this way is opened as a picture element.
      return await readDrawing(blob);
    }
    try {
      return small(bitmap, bitmap.width, bitmap.height);
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
}

function small(source: CanvasImageSource, width: number, height: number): SmallPicture | null {
  if (!(width > 0 && height > 0)) return null;
  const scale = Math.min(1, SMALL / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return { canvas, width, height, scale };
}

async function readDrawing(blob: Blob): Promise<SmallPicture | null> {
  const address = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.decoding = "async";
    image.src = address;
    await image.decode();
    return small(image, image.naturalWidth, image.naturalHeight);
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(address);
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

// A picture laid on the surface in its own shape (a decoration): it is drawn, in its real
// proportions and turn, into a small copy of exactly the icon's place. Answers how bright its
// visible pixels are there and how much of the icon they really cover (0..1).
//   undefined — the picture cannot be read
const SHAPE_SIZE = 24;
async function shapeUnderMark(layer: MarkLayer, mark: Box, aspect: number): Promise<{ luminance: number | null; cover: number } | undefined> {
  const picture = await loadPicture(layer.url);
  if (!picture) return undefined;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = SHAPE_SIZE;
    canvas.height = SHAPE_SIZE;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return undefined;
    // Lengths in units of the surface height: the surface is `aspect` wide and 1 high.
    const markW = mark.w * aspect;
    if (!(markW > 0 && mark.h > 0)) return undefined;
    const width = layer.box.w * aspect;
    const height = layer.natural ? (width * picture.height) / picture.width : layer.box.h;
    ctx.setTransform(SHAPE_SIZE / markW, 0, 0, SHAPE_SIZE / mark.h, (-mark.x * aspect * SHAPE_SIZE) / markW, (-mark.y * SHAPE_SIZE) / mark.h);
    ctx.translate((layer.box.x + layer.box.w / 2) * aspect, layer.box.y + layer.box.h / 2);
    ctx.rotate(((layer.turn ?? 0) * Math.PI) / 180);
    ctx.drawImage(picture.canvas, -width / 2, -height / 2, width, height);
    const data = ctx.getImageData(0, 0, SHAPE_SIZE, SHAPE_SIZE).data;
    let alpha = 0;
    for (let i = 3; i < data.length; i += 4) alpha += (data[i] ?? 0) / 255;
    const cover = alpha / (SHAPE_SIZE * SHAPE_SIZE);
    return { luminance: layer.tint ? colourLuminance(layer.tint) : luminanceOf(data), cover };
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

// The luminance under the icon in frames spread over a film, read from a separate silent copy of
// the film so the one being watched is never touched. Each frame is looked at in four parts, so
// a place that is half bright and half dark is not mistaken for a grey one. A video window that
// only shows its opening picture is judged by that picture alone. Null when the film or its
// pixels cannot be read. Looked at once per film and place.
const FRAME_POINTS = [0.02, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.98];
const films = new Map<string, Promise<number[] | null>>();
// The four quarters of a small square copy of what lies under the icon.
function quarters(ctx: CanvasRenderingContext2D, size: number): number[] {
  const half = size / 2;
  const out: number[] = [];
  for (const [x, y] of [[0, 0], [half, 0], [0, half], [half, half]] as const) {
    const luminance = luminanceOf(ctx.getImageData(x, y, half, half).data);
    if (luminance !== null) out.push(luminance);
  }
  return out;
}
async function readFilm(url: string, layer: MarkLayer, part: Box, aspect: number): Promise<number[] | null> {
  if (typeof document === "undefined" || window.location.protocol === "file:") return null;
  const video = document.createElement("video");
  try {
    video.crossOrigin = "anonymous";
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    const ready = waitFor(video, "loadeddata", 10000);
    video.src = url;
    if (!(await ready) || !(video.videoWidth > 0)) return null;
    const crop = sourceCrop(layer, part, aspect, video.videoWidth, video.videoHeight);
    if (!crop) return null;
    const canvas = document.createElement("canvas");
    canvas.width = 16;
    canvas.height = 16;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    const look = (): number[] => {
      ctx.clearRect(0, 0, 16, 16);
      ctx.drawImage(video, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, 16, 16);
      return quarters(ctx, 16);
    };
    // The opening picture, which is what a film shows before it is played.
    const out: number[] = look();
    if (layer.still || !Number.isFinite(video.duration) || !(video.duration > 0)) return out.length > 0 ? out : null;
    for (const point of FRAME_POINTS) {
      const seeked = waitFor(video, "seeked", 6000);
      video.currentTime = video.duration * point;
      if (!(await seeked)) continue;
      out.push(...look());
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
  const key = `${url}|${layer.still ? "still" : "film"}|${[part.x, part.y, part.w, part.h].map((n) => n.toFixed(3)).join(",")}`;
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
    // A picture in its own shape (a decoration): its visible pixels under the icon decide.
    if (layer.url && (layer.natural || layer.turn || layer.tint)) {
      const shape = await shapeUnderMark(layer, mark, aspect);
      // Unreadable, or only its edge touches the icon: what lies beneath decides.
      if (!shape || shape.cover < PARTIAL_SHARE) continue;
      if (shape.luminance !== null) samples.push(shape.luminance);
      // Opaque under the whole icon: nothing beneath it is seen there.
      if (shape.cover >= 0.97 && shape.luminance !== null) return toneForLuminances(samples);
      continue;
    }
    const part = overlap(layer.box, mark);
    const share = part ? (part.w * part.h) / area : 0;
    if (!part || share < (layer.partial ? PARTIAL_SHARE : 0.05)) continue;
    // Whether this layer hides everything beneath the larger part of the icon.
    const covers = !layer.partial && share >= 0.5;
    if (layer.colour) {
      // A faint plate hardly changes what is seen through it.
      if (typeof layer.strength === "number" && layer.strength < 0.5) continue;
      const luminance = colourLuminance(layer.colour);
      if (luminance !== null) samples.push(luminance);
      else if (covers) return null;
    } else if (layer.video) {
      let frames = await luminancesOfFilm(layer, part, aspect);
      // The film cannot be read: the picture it was made from stands in, when there is one.
      if (!frames && layer.poster) {
        const luminance = await luminanceOfPicture({ ...layer, url: layer.poster }, part, aspect);
        if (typeof luminance === "number") frames = [luminance];
      }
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

// The luminances of the flat colours (text, a plate) that really lie under the icon, for a
// preview that reads its picture itself.
export function flatLuminancesUnder(layers: readonly MarkLayer[], mark: Box): number[] {
  const area = mark.w * mark.h;
  const out: number[] = [];
  for (const layer of layers) {
    if (!layer.colour || (typeof layer.strength === "number" && layer.strength < 0.5)) continue;
    const part = overlap(layer.box, mark);
    if (!part || (part.w * part.h) / area < PARTIAL_SHARE) continue;
    const luminance = colourLuminance(layer.colour);
    if (luminance !== null) out.push(luminance);
  }
  return out;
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
