// Picture work done in the administrator's own browser for the original-image
// editor: nothing here calls a server or an outside service.

export interface EditState {
  /** 100 = the stored size. */
  scale: number;
  rotation: number;
  /** 5…100. */
  opacity: number;
  /** Cut away fully transparent margins. */
  trim: boolean;
  /** Pad to a square canvas, the picture centred. */
  square: boolean;
}
export const NO_EDIT: EditState = { scale: 100, rotation: 0, opacity: 100, trim: false, square: false };
const MAX_SIDE = 4096;

export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("bad_image"));
    image.src = url;
  });
}

export function blobUrlOfBase64(dataBase64: string, mime: string): string {
  const binary = atob(dataBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: mime }));
}

/**
 * The picture as a canvas at its stored size (an SVG without its own size gets
 * 1024 px). `minSide` enlarges a small vector drawing, which loses nothing.
 */
export function canvasOfImage(image: HTMLImageElement, minSide = 0): HTMLCanvasElement {
  const grow = Math.max(1, minSide / Math.max(image.naturalWidth || 1024, image.naturalHeight || 1024));
  const width = Math.round((image.naturalWidth || 1024) * grow);
  const height = Math.round((image.naturalHeight || 1024) * grow);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d")?.drawImage(image, 0, 0, width, height);
  return canvas;
}

/**
 * Makes the plain background transparent: every pixel connected to the picture's
 * edge whose colour is close to the corner colour. Inner areas of the same
 * colour that the edge cannot reach stay as they are.
 */
export function removePlainBackground(source: HTMLCanvasElement, tolerance: number): HTMLCanvasElement {
  const { width, height } = source;
  const out = document.createElement("canvas");
  out.width = width;
  out.height = height;
  const ctx = out.getContext("2d");
  if (!ctx) return source;
  ctx.drawImage(source, 0, 0);
  const image = ctx.getImageData(0, 0, width, height);
  const px = image.data;
  const [r0, g0, b0] = [px[0] ?? 255, px[1] ?? 255, px[2] ?? 255];
  const limit = tolerance * tolerance * 3;
  const near = (i: number) => {
    const dr = (px[i] ?? 0) - r0, dg = (px[i + 1] ?? 0) - g0, db = (px[i + 2] ?? 0) - b0;
    return dr * dr + dg * dg + db * db <= limit;
  };
  const seen = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let head = 0, tail = 0;
  const push = (x: number, y: number) => {
    const p = y * width + x;
    if (seen[p]) return;
    seen[p] = 1;
    if ((px[p * 4 + 3] ?? 0) === 0 || near(p * 4)) queue[tail++] = p;
  };
  for (let x = 0; x < width; x += 1) { push(x, 0); push(x, height - 1); }
  for (let y = 0; y < height; y += 1) { push(0, y); push(width - 1, y); }
  while (head < tail) {
    const p = queue[head++] ?? 0;
    px[p * 4 + 3] = 0;
    const x = p % width, y = (p - x) / width;
    if (x > 0) push(x - 1, y);
    if (x < width - 1) push(x + 1, y);
    if (y > 0) push(x, y - 1);
    if (y < height - 1) push(x, y + 1);
  }
  ctx.putImageData(image, 0, 0);
  return out;
}

function trimmed(canvas: HTMLCanvasElement): HTMLCanvasElement {
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  const { width, height } = canvas;
  const px = ctx.getImageData(0, 0, width, height).data;
  let top = height, left = width, right = -1, bottom = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if ((px[(y * width + x) * 4 + 3] ?? 0) > 0) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
  }
  if (right < left || bottom < top) return canvas;
  const out = document.createElement("canvas");
  out.width = right - left + 1;
  out.height = bottom - top + 1;
  out.getContext("2d")?.drawImage(canvas, left, top, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

/** The edited picture. The aspect ratio is always kept; transparent pixels stay transparent. */
export function renderEdit(source: HTMLCanvasElement, edit: EditState): HTMLCanvasElement {
  const angle = (edit.rotation * Math.PI) / 180;
  const cos = Math.abs(Math.cos(angle)), sin = Math.abs(Math.sin(angle));
  let factor = edit.scale / 100;
  const box = (f: number) => ({ w: source.width * f * cos + source.height * f * sin, h: source.width * f * sin + source.height * f * cos });
  const largest = Math.max(box(factor).w, box(factor).h);
  if (largest > MAX_SIDE) factor *= MAX_SIDE / largest;
  const size = box(factor);
  let canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(size.w));
  canvas.height = Math.max(1, Math.round(size.h));
  const ctx = canvas.getContext("2d");
  if (!ctx) return source;
  ctx.imageSmoothingQuality = "high";
  ctx.globalAlpha = Math.min(1, Math.max(0.05, edit.opacity / 100));
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(angle);
  ctx.drawImage(source, (-source.width * factor) / 2, (-source.height * factor) / 2, source.width * factor, source.height * factor);
  if (edit.trim) canvas = trimmed(canvas);
  if (edit.square && canvas.width !== canvas.height) {
    const side = Math.max(canvas.width, canvas.height);
    const padded = document.createElement("canvas");
    padded.width = side;
    padded.height = side;
    padded.getContext("2d")?.drawImage(canvas, (side - canvas.width) / 2, (side - canvas.height) / 2);
    canvas = padded;
  }
  return canvas;
}

/** True when at least one pixel is not fully opaque. */
export function hasTransparency(canvas: HTMLCanvasElement): boolean {
  const px = canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data;
  if (!px) return false;
  for (let i = 3; i < px.length; i += 4) if ((px[i] ?? 255) < 255) return true;
  return false;
}

/** The smallest see-through part of a picture that counts as a transparent decoration. */
export const MIN_TRANSPARENT_SHARE = 0.02;

/** The share of pixels that are really see-through (0…1). */
export function transparentShare(canvas: HTMLCanvasElement): number {
  const px = canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data;
  if (!px || px.length === 0) return 0;
  let clear = 0;
  for (let i = 3; i < px.length; i += 4) if ((px[i] ?? 255) < 128) clear += 1;
  return clear / (px.length / 4);
}

export function pngOf(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("bad_image"))), "image/png"));
}

export function textOfBase64(dataBase64: string): string {
  const binary = atob(dataBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

const round = (n: number): string => String(Math.round(n * 100) / 100);

/**
 * The same size, rotation, opacity and square-canvas edit applied to a vector
 * drawing WITHOUT turning it into pixels: the original drawing is placed,
 * unchanged, inside a new vector file. The result is still a vector file, so
 * customers can still recolour it in the Memory Book. Null when the drawing
 * states no usable size (then only a flat copy can be made).
 */
export function editedSvg(text: string, edit: EditState): string | null {
  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  const root = doc.documentElement;
  if (!root || root.localName !== "svg" || doc.getElementsByTagName("parsererror").length) return null;
  const px = (value: string | null): number | null => {
    const found = value ? /^\s*([0-9.]+)\s*(?:px)?\s*$/.exec(value) : null;
    const n = found ? Number(found[1]) : Number.NaN;
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const box = (root.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  const boxed = box.length === 4 && box.every(Number.isFinite) && (box[2] ?? 0) > 0 && (box[3] ?? 0) > 0;
  const width = px(root.getAttribute("width")) ?? (boxed ? box[2] ?? null : null);
  const height = px(root.getAttribute("height")) ?? (boxed ? box[3] ?? null : null);
  if (!width || !height) return null;
  if (!boxed) root.setAttribute("viewBox", `0 0 ${round(width)} ${round(height)}`);

  const angle = (edit.rotation * Math.PI) / 180;
  const cos = Math.abs(Math.cos(angle)), sin = Math.abs(Math.sin(angle));
  let factor = edit.scale / 100;
  const outer = (f: number) => ({ w: width * f * cos + height * f * sin, h: width * f * sin + height * f * cos });
  const largest = Math.max(outer(factor).w, outer(factor).h);
  if (largest > MAX_SIDE) factor *= MAX_SIDE / largest;
  const innerW = width * factor, innerH = height * factor;
  let { w, h } = outer(factor);
  if (edit.square) w = h = Math.max(w, h);

  root.setAttribute("width", round(innerW));
  root.setAttribute("height", round(innerH));
  root.removeAttribute("x");
  root.removeAttribute("y");
  const opacity = Math.min(1, Math.max(0.05, edit.opacity / 100));
  const inner = new XMLSerializer().serializeToString(root);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${round(w)}" height="${round(h)}" viewBox="0 0 ${round(w)} ${round(h)}">`
    + `<g transform="translate(${round(w / 2)} ${round(h / 2)}) rotate(${Math.round(edit.rotation)}) translate(${round(-innerW / 2)} ${round(-innerH / 2)})"${opacity < 1 ? ` opacity="${opacity}"` : ""}>`
    + `${inner}</g></svg>`;
}
