// One drawing routine for the editor preview and the finished PNG, so the download
// matches what the visitor sees. Browser-only: runs on a canvas in the page.
import { REF, isUniform, type Layer, type PhotoLayer, type TextLayer } from "./model";

export type EditorAssets = ReadonlyMap<string, HTMLImageElement>;
const LINE_HEIGHT = 1.25;

let measurer: CanvasRenderingContext2D | null = null;
function measureContext(): CanvasRenderingContext2D | null {
  if (measurer) return measurer;
  if (typeof document === "undefined") return null;
  measurer = document.createElement("canvas").getContext("2d");
  return measurer;
}
export const fontOf = (layer: Pick<TextLayer, "size" | "font">) => `400 ${layer.size}px ${layer.font}`;

/** Wraps the text inside the block width; the same lines are used on screen and in the file. */
export function textLines(layer: TextLayer): string[] {
  const ctx = measureContext();
  const paragraphs = layer.text.split("\n");
  if (!ctx) return paragraphs;
  ctx.font = fontOf(layer);
  const fits = (value: string) => ctx.measureText(value).width <= layer.w;
  const lines: string[] = [];
  for (const paragraph of paragraphs) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (fits(candidate)) { line = candidate; continue; }
      if (line) lines.push(line);
      line = "";
      // A single word wider than the block is split by characters instead of overflowing.
      let piece = "";
      for (const char of Array.from(word)) {
        if (piece && !fits(piece + char)) { lines.push(piece); piece = char; } else piece += char;
      }
      line = piece;
    }
    lines.push(line);
  }
  return lines;
}
export function layerSize(layer: Layer): { w: number; h: number } {
  if (layer.kind === "photo") return { w: layer.w, h: isUniform(layer.shape) ? layer.w : layer.h };
  return { w: layer.w, h: Math.max(1, textLines(layer).length) * layer.size * LINE_HEIGHT };
}

function shapePath(ctx: CanvasRenderingContext2D, layer: PhotoLayer, w: number, h: number, inset: number) {
  ctx.beginPath();
  if (layer.shape === "circle" || layer.shape === "oval") ctx.ellipse(0, 0, Math.max(0.5, w / 2 - inset), Math.max(0.5, h / 2 - inset), 0, 0, Math.PI * 2);
  else ctx.rect(-w / 2 + inset, -h / 2 + inset, Math.max(1, w - inset * 2), Math.max(1, h - inset * 2));
}
function drawPhoto(ctx: CanvasRenderingContext2D, layer: PhotoLayer, image: HTMLImageElement | undefined) {
  const { w, h } = layerSize(layer);
  ctx.save();
  shapePath(ctx, layer, w, h, 0);
  ctx.clip();
  if (image && image.naturalWidth > 0 && image.naturalHeight > 0) {
    // Cover the frame in the photo's own proportions: never stretched, only cropped.
    const scale = Math.max(w / image.naturalWidth, h / image.naturalHeight) * layer.zoom;
    const dw = image.naturalWidth * scale;
    const dh = image.naturalHeight * scale;
    ctx.drawImage(image, -dw / 2 + layer.panX * (dw - w) / 2, -dh / 2 + layer.panY * (dh - h) / 2, dw, dh);
  } else {
    ctx.fillStyle = "rgba(255,255,255,.35)";
    ctx.fill();
  }
  ctx.restore();
  if (layer.borderWidth > 0) {
    shapePath(ctx, layer, w, h, layer.borderWidth / 2);
    ctx.lineWidth = layer.borderWidth;
    ctx.strokeStyle = layer.borderColor;
    ctx.stroke();
  }
}
function drawText(ctx: CanvasRenderingContext2D, layer: TextLayer, pixelScale: number) {
  const lines = textLines(layer);
  const lineHeight = layer.size * LINE_HEIGHT;
  const top = -(lines.length * lineHeight) / 2;
  const x = layer.align === "left" ? -layer.w / 2 : layer.align === "right" ? layer.w / 2 : 0;
  ctx.font = fontOf(layer);
  ctx.textAlign = layer.align;
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  const shadow = (on: boolean) => {
    // Canvas shadows ignore the drawing scale, so they are scaled by hand to match every size.
    ctx.shadowColor = on ? "rgba(0,0,0,.55)" : "transparent";
    ctx.shadowBlur = on ? layer.size * 0.18 * pixelScale : 0;
    ctx.shadowOffsetY = on ? layer.size * 0.05 * pixelScale : 0;
  };
  if (layer.outline) {
    shadow(layer.shadow);
    ctx.lineWidth = layer.outlineWidth * 2;
    ctx.strokeStyle = layer.outlineColor;
    lines.forEach((line, i) => ctx.strokeText(line, x, top + lineHeight * (i + 0.5)));
  }
  shadow(layer.shadow && !layer.outline);
  ctx.fillStyle = layer.color;
  lines.forEach((line, i) => ctx.fillText(line, x, top + lineHeight * (i + 0.5)));
  shadow(false);
}

/** Draws the whole card into a canvas of the given pixel size. */
export function drawCard(ctx: CanvasRenderingContext2D, input: { template: HTMLImageElement; width: number; height: number; layers: readonly Layer[]; assets: EditorAssets }) {
  const scale = input.width / REF;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, input.width, input.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(input.template, 0, 0, input.width, input.height);
  for (const layer of input.layers) {
    ctx.save();
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.translate(layer.x, layer.y);
    ctx.rotate((layer.rotation * Math.PI) / 180);
    ctx.globalAlpha = layer.opacity;
    if (layer.kind === "photo") drawPhoto(ctx, layer, input.assets.get(layer.asset));
    else drawText(ctx, layer, scale);
    ctx.restore();
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/** The finished picture at the template's own pixel size, made entirely in the browser. */
export async function composeCardPng(input: { template: HTMLImageElement; layers: readonly Layer[]; assets: EditorAssets; fileName: string }): Promise<File> {
  const width = input.template.naturalWidth;
  const height = input.template.naturalHeight;
  if (!width || !height) throw new Error("media_empty");
  await loadLayerFonts(input.layers);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas_unavailable");
    drawCard(ctx, { template: input.template, width, height, layers: input.layers, assets: input.assets });
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b && b.size > 0 ? resolve(b) : reject(new Error("encode_failed"))), "image/png"));
    return new File([blob], input.fileName, { type: "image/png" });
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** Waits for the approved fonts a text uses, including the glyphs of its own language. */
export async function loadLayerFonts(layers: readonly Layer[]): Promise<void> {
  if (typeof document === "undefined" || !document.fonts) return;
  await Promise.all(layers.filter((l): l is TextLayer => l.kind === "text").map((l) => document.fonts.load(fontOf(l), l.text || "Aa").catch(() => [])));
}

export function loadImage(url: string, crossOrigin: boolean): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    if (crossOrigin) image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("image_unavailable"));
    image.src = url;
  });
}
