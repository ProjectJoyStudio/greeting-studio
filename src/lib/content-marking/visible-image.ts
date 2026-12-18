// Project Joy's own visible marking for pictures: draws the official EU "AI" icon (icon.ts: the
// official outlines, 50% disc, bottom-right, black or white by contrast) into PNG and JPEG files.
// Pure JavaScript on the web server. It keeps transparency, the colour profile and the photo's
// orientation. What it cannot take (WebP, 16-bit PNG, very large pictures) it declines before
// starting, so the marking worker's picture engine can take the file instead.
import { jpegSegments } from "./c2pa";
import { EngineNotStartedError, type ApplyResult, type MarkingEngine, type MarkingFile } from "./engines";
import { sniffFormat } from "./formats";
import { EU_ICON, VISIBLE_MARK_OPACITY, pickIconTone, visibleMarkPlacement, type IconTone, type MarkPlacement } from "./icon";

// ---- The icon as coverage (0..1 per pixel), from the official outlines ------------------------

const STEPS = 20;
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

const SUB = 4;
function coverage(paths: readonly string[], size: number): Float32Array {
  const scale = size / EU_ICON.size;
  const edges: { x0: number; y0: number; x1: number; y1: number }[] = [];
  for (const d of paths) {
    for (const poly of flattenPath(d)) {
      for (let j = 0; j < poly.length; j += 2) {
        const k = (j + 2) % poly.length;
        const x0 = ((poly[j] ?? 0) - EU_ICON.x) * scale, y0 = ((poly[j + 1] ?? 0) - EU_ICON.y) * scale;
        const x1 = ((poly[k] ?? 0) - EU_ICON.x) * scale, y1 = ((poly[k + 1] ?? 0) - EU_ICON.y) * scale;
        if (y0 !== y1) edges.push({ x0, y0, x1, y1 });
      }
    }
  }
  const cov = new Float32Array(size * size);
  for (let row = 0; row < size; row++) {
    for (let s = 0; s < SUB; s++) {
      const yy = row + (s + 0.5) / SUB;
      const hits: { x: number; dir: number }[] = [];
      for (const e of edges) {
        if (yy >= Math.min(e.y0, e.y1) && yy < Math.max(e.y0, e.y1)) hits.push({ x: e.x0 + ((yy - e.y0) * (e.x1 - e.x0)) / (e.y1 - e.y0), dir: e.y1 > e.y0 ? 1 : -1 });
      }
      hits.sort((a, b) => a.x - b.x);
      let winding = 0, from = 0;
      for (const h of hits) {
        const was = winding !== 0;
        winding += h.dir;
        if (!was && winding !== 0) from = h.x;
        else if (was && winding === 0) {
          const a = Math.max(0, from), b = Math.min(size, h.x);
          for (let px = Math.floor(a); px < b; px++) {
            const i = row * size + px;
            cov[i] = (cov[i] ?? 0) + (Math.min(b, px + 1) - Math.max(a, px)) / SUB;
          }
        }
      }
    }
  }
  return cov;
}

function over(data: Uint8Array, i: number, colour: readonly [number, number, number], alpha: number): void {
  if (alpha <= 0) return;
  const back = (data[i + 3] ?? 0) / 255;
  const out = alpha + back * (1 - alpha);
  for (let c = 0; c < 3; c++) data[i + c] = Math.round(((colour[c] ?? 0) * alpha + (data[i + c] ?? 0) * back * (1 - alpha)) / out);
  data[i + 3] = Math.round(out * 255);
}

const TONES: Record<IconTone, { disc: readonly [number, number, number]; letters: readonly [number, number, number] }> = {
  black: { disc: [0, 0, 0], letters: [255, 255, 255] },
  white: { disc: [255, 255, 255], letters: [0x1d, 0x1d, 0x1b] },
};

// Where a point of the picture as the viewer sees it is stored, for an Exif orientation (1..8).
// `w` and `h` are the stored sizes.
function storedIndex(orientation: number, w: number, h: number, vx: number, vy: number): number {
  let x = vx, y = vy;
  switch (orientation) {
    case 2: x = w - 1 - vx; break;
    case 3: x = w - 1 - vx; y = h - 1 - vy; break;
    case 4: y = h - 1 - vy; break;
    case 5: x = vy; y = vx; break;
    case 6: x = vy; y = h - 1 - vx; break;
    case 7: x = w - 1 - vy; y = h - 1 - vx; break;
    case 8: x = w - 1 - vy; y = vx; break;
  }
  return (y * w + x) * 4;
}

// Draws the icon into RGBA pixels (in place) at the bottom-right corner the viewer sees, and says
// where (in the viewer's coordinates) and in which colour.
export function drawIcon(rgba: Uint8Array, width: number, height: number, orientation = 1): { tone: IconTone; box: MarkPlacement; at: (vx: number, vy: number) => number } {
  const turned = orientation >= 5 && orientation <= 8;
  const seenW = turned ? height : width, seenH = turned ? width : height;
  const at = (vx: number, vy: number): number => storedIndex(orientation, width, height, vx, vy);
  const box = visibleMarkPlacement(seenW, seenH);
  const size = Math.min(box.size, seenW - box.x, seenH - box.y);
  const under = new Uint8Array(size * size * 4);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const i = at(box.x + c, box.y + r);
      under.set(rgba.subarray(i, i + 4), (r * size + c) * 4);
    }
  }
  const tone = pickIconTone(under);
  const disc = coverage([EU_ICON.disc], box.size);
  const letters = coverage(EU_ICON.letters, box.size);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const i = at(box.x + c, box.y + r);
      const k = r * box.size + c;
      over(rgba, i, TONES[tone].disc, Math.min(1, disc[k] ?? 0) * VISIBLE_MARK_OPACITY);
      over(rgba, i, TONES[tone].letters, Math.min(1, letters[k] ?? 0));
    }
  }
  return { tone, box: { ...box, size }, at };
}

// ---- Reading and writing pictures -------------------------------------------------------------

// The web server keeps the decoded picture in memory; larger ones go to the marking worker.
const MAX_PIXELS = 8_000_000;
interface Picture { kind: "png" | "jpeg"; width: number; height: number; rgba: Uint8Array; alpha: boolean; orientation: number }
const declined = (reason: string): never => { throw new EngineNotStartedError(reason); };

async function jpegLib(): Promise<typeof import("jpeg-js")> {
  const mod = await import("jpeg-js");
  return (mod as { default?: typeof import("jpeg-js") }).default ?? mod;
}

// The orientation (1..8) in an Exif block that starts with its TIFF header. 1 when there is none.
function tiffOrientation(t: Uint8Array): number {
  try {
    const le = t[0] === 0x49;
    const r16 = (p: number): number => (le ? (t[p] ?? 0) | ((t[p + 1] ?? 0) << 8) : ((t[p] ?? 0) << 8) | (t[p + 1] ?? 0));
    const ifd = le ? r16(4) | (r16(6) << 16) : (r16(4) << 16) | r16(6);
    const count = r16(ifd);
    for (let k = 0; k < count && k < 200; k++) {
      if (r16(ifd + 2 + k * 12) === 0x0112) {
        const value = r16(ifd + 2 + k * 12 + 8);
        return value >= 1 && value <= 8 ? value : 1;
      }
    }
  } catch { /* unreadable Exif: treated as not rotated */ }
  return 1;
}

interface PngChunk { type: string; start: number; end: number; data: Uint8Array }
function pngChunks(b: Uint8Array): PngChunk[] {
  const out: PngChunk[] = [];
  let p = 8;
  while (p + 12 <= b.length) {
    const len = (((b[p] ?? 0) << 24) | ((b[p + 1] ?? 0) << 16) | ((b[p + 2] ?? 0) << 8) | (b[p + 3] ?? 0)) >>> 0;
    const type = String.fromCharCode(b[p + 4] ?? 0, b[p + 5] ?? 0, b[p + 6] ?? 0, b[p + 7] ?? 0);
    if (p + 12 + len > b.length) break;
    out.push({ type, start: p, end: p + 12 + len, data: b.subarray(p + 8, p + 8 + len) });
    if (type === "IEND") break;
    p += 12 + len;
  }
  return out;
}
// Colour and display information that must travel with the pixels.
const PNG_KEEP = ["iCCP", "sRGB", "gAMA", "cHRM", "pHYs", "eXIf"];

async function decodePicture(file: MarkingFile): Promise<Picture> {
  const format = sniffFormat(file.bytes);
  if (format === "png") {
    const b = file.bytes;
    const width = (((b[16] ?? 0) << 24) | ((b[17] ?? 0) << 16) | ((b[18] ?? 0) << 8) | (b[19] ?? 0)) >>> 0;
    const height = (((b[20] ?? 0) << 24) | ((b[21] ?? 0) << 16) | ((b[22] ?? 0) << 8) | (b[23] ?? 0)) >>> 0;
    if (width === 0 || height === 0 || width * height > MAX_PIXELS) declined("picture_too_large");
    const { decode, convertIndexedToRgb } = await import("fast-png");
    const png = decode(b);
    const n = png.width * png.height;
    const exif = pngChunks(b).find((c) => c.type === "eXIf");
    const orientation = exif ? tiffOrientation(exif.data) : 1;
    const rgba = new Uint8Array(n * 4);
    if (png.palette) {
      // Indexed colours, with or without transparent entries.
      const flat = convertIndexedToRgb(png);
      const ch = flat.length === n * 4 ? 4 : 3;
      for (let p = 0; p < n; p++) {
        rgba[p * 4] = flat[p * ch] ?? 0;
        rgba[p * 4 + 1] = flat[p * ch + 1] ?? 0;
        rgba[p * 4 + 2] = flat[p * ch + 2] ?? 0;
        rgba[p * 4 + 3] = ch === 4 ? (flat[p * ch + 3] ?? 255) : 255;
      }
      return { kind: "png", width: png.width, height: png.height, rgba, alpha: ch === 4, orientation };
    }
    // 16-bit pictures would lose depth here, and a single transparent colour needs another path.
    if (png.depth !== 8 || png.transparency) declined("picture_encoding_not_supported");
    const ch = png.channels;
    for (let p = 0; p < n; p++) {
      const v = (k: number): number => png.data[p * ch + k] ?? 0;
      const grey = ch < 3;
      rgba[p * 4] = v(0);
      rgba[p * 4 + 1] = grey ? v(0) : v(1);
      rgba[p * 4 + 2] = grey ? v(0) : v(2);
      rgba[p * 4 + 3] = ch === 2 ? v(1) : ch === 4 ? v(3) : 255;
    }
    return { kind: "png", width: png.width, height: png.height, rgba, alpha: ch === 2 || ch === 4, orientation };
  }
  if (format === "jpeg") {
    const exif = jpegSegments(file.bytes).find((s) => s.marker === 0xe1 && String.fromCharCode(...s.data.subarray(0, 4)) === "Exif");
    const orientation = exif ? tiffOrientation(exif.data.subarray(6)) : 1;
    const jpeg = await jpegLib();
    let out: { width: number; height: number; data: Uint8Array };
    try {
      out = jpeg.decode(file.bytes, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: MAX_PIXELS / 1_000_000, maxMemoryUsageInMB: 96 });
    } catch {
      return declined("picture_too_large_or_not_supported");
    }
    return { kind: "jpeg", width: out.width, height: out.height, rgba: out.data, alpha: false, orientation };
  }
  return declined("picture_format_not_supported");
}

function insert(into: Uint8Array, at: number, parts: readonly Uint8Array[]): Uint8Array {
  if (parts.length === 0) return into;
  const joined = new Uint8Array(into.length + parts.reduce((n, p) => n + p.length, 0));
  joined.set(into.subarray(0, at), 0);
  let p = at;
  for (const part of parts) { joined.set(part, p); p += part.length; }
  joined.set(into.subarray(at), p);
  return joined;
}

async function encodePicture(picture: Picture, original: Uint8Array): Promise<Uint8Array> {
  if (picture.kind === "png") {
    const { encode } = await import("fast-png");
    let out: Uint8Array;
    if (picture.alpha) out = encode({ width: picture.width, height: picture.height, data: picture.rgba, depth: 8, channels: 4 });
    else {
      const n = picture.width * picture.height;
      const rgb = new Uint8Array(n * 3);
      for (let p = 0; p < n; p++) rgb.set(picture.rgba.subarray(p * 4, p * 4 + 3), p * 3);
      out = encode({ width: picture.width, height: picture.height, data: rgb, depth: 8, channels: 3 });
    }
    // Lossless pixels; the colour profile, resolution and orientation chunks are copied unchanged, after the header.
    const written = pngChunks(out).map((c) => c.type);
    const keep = pngChunks(original).filter((c) => PNG_KEEP.includes(c.type) && !written.includes(c.type)).map((c) => original.subarray(c.start, c.end));
    return insert(out, 33, keep);
  }
  const jpeg = await jpegLib();
  const out = new Uint8Array(jpeg.encode({ data: picture.rgba, width: picture.width, height: picture.height }, 95).data);
  // Keep the photo's Exif (orientation included) and colour profile: without them it could turn or shift colour.
  const keep = jpegSegments(original)
    .filter((s) => (s.marker === 0xe1 && String.fromCharCode(...s.data.subarray(0, 4)) === "Exif") || (s.marker === 0xe2 && String.fromCharCode(...s.data.subarray(0, 11)) === "ICC_PROFILE"))
    .map((s) => original.subarray(s.start, s.start + 4 + s.data.length));
  const first = jpegSegments(out)[0];
  return insert(out, first && first.marker === 0xe0 ? first.start + 4 + first.data.length : 2, keep);
}

async function apply(file: MarkingFile): Promise<ApplyResult> {
  const picture = await decodePicture(file);
  drawIcon(picture.rgba, picture.width, picture.height, picture.orientation);
  const bytes = await encodePicture(picture, file.bytes);
  return { file: { bytes, media: "image", contentType: picture.kind === "png" ? "image/png" : "image/jpeg" } };
}

// The icon counts as found only when the marked picture equals "the original with the icon drawn in":
// inside the icon's box it must match that drawing (and be closer to it than to the original),
// outside the box it must still be the original picture.
async function verify(file: MarkingFile, context?: { before?: MarkingFile }): Promise<{ verified: boolean }> {
  if (!context?.before) return { verified: false };
  try {
    const before = await decodePicture(context.before);
    const after = await decodePicture(file);
    if (before.width !== after.width || before.height !== after.height || before.orientation !== after.orientation) return { verified: false };
    const expected = before.rgba.slice();
    const { box, at } = drawIcon(expected, before.width, before.height, before.orientation);
    const boxed = new Uint8Array(before.width * before.height);
    for (let r = 0; r < box.size; r++) for (let c = 0; c < box.size; c++) boxed[at(box.x + c, box.y + r) / 4] = 1;
    const lossy = after.kind === "jpeg";
    let toExpected = 0, toOriginal = 0, inside = 0, outside = 0, drift = 0;
    for (let y = 0; y < before.height; y++) {
      for (let x = 0; x < before.width; x++) {
        const isIn = boxed[y * before.width + x] === 1;
        if (!isIn && (x % 5 !== 0 || y % 5 !== 0)) continue;
        const i = (y * before.width + x) * 4;
        // Transparency counts too: a picture must stay as transparent as it was.
        for (let c = 0; c < 4; c++) {
          const v = after.rgba[i + c] ?? 0;
          if (isIn) { toExpected += Math.abs(v - (expected[i + c] ?? 0)); toOriginal += Math.abs(v - (before.rgba[i + c] ?? 0)); }
          else drift += Math.abs(v - (before.rgba[i + c] ?? 0));
        }
        if (isIn) inside += 4; else outside += 4;
      }
    }
    if (inside === 0) return { verified: false };
    const drawn = toExpected / inside <= (lossy ? 10 : 1) && toExpected < toOriginal;
    const kept = outside === 0 || drift / outside <= (lossy ? 6 : 0.01);
    return { verified: drawn && kept };
  } catch {
    return { verified: false };
  }
}

export const visibleImageEngine: MarkingEngine = {
  id: "pj.visible.eu-icon.image",
  source: "project_joy",
  channel: "visible",
  media: ["image"],
  formats: ["png", "jpeg"],
  role: "primary",
  alters: true,
  availability: () => ({ available: true }),
  apply: (file) => apply(file),
  verify,
};
