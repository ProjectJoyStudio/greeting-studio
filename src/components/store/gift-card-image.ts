// Draws the front of a prepared gift as one picture file for sending: the
// gift's frozen artwork with its standard text layers (JOY, title, credit
// amount) laid out by the same rules as GiftDesignFace. Browser only.
// The artwork is read through the gift's own link token from this site, so
// the canvas is never blocked by another origin. The greeting is on the
// reverse side and is never part of this picture.
import type { HoldKind } from "@/lib/content-marking/hold";
import {
  GIFT_LAYERS, GIFT_LAYER_SIDE, GIFT_LINE_HEIGHT, fittedGiftSize, giftFontFamily, isLightColor, isSiteGiftFont,
  type GiftLayer, type GiftLayerId, type GiftLayout,
} from "@/lib/gift-cards/model";

const W = 1600;
const H = 1000;
const WEIGHT: Record<GiftLayerId, number> = { brand: 600, title: 600, amount: 600, description: 400, greeting: 500 };
const PLATE = { light: "rgba(255, 255, 255, 0.82)", dark: "rgba(24, 16, 8, 0.58)" } as const;

export interface GiftImageInput {
  token: string;
  /** The gift's own front layout; null = the standard card without a picture. */
  layout: GiftLayout | null;
  /** Standard texts, already in the gift's saved sharing language. */
  title: string;
  amount: number;
  creditsWord: string;
  /**
   * The artwork to draw from instead of the one behind the token. Used when AI content marking
   * is on: the owner then draws from the original artwork, and the finished picture is marked
   * once on the server, so an icon is never drawn twice.
   */
  artwork?: Blob;
}

const cssVar = (name: string, fallback: string): string =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
const family = (font: string): string =>
  font === "display" ? cssVar("--font-display", "serif") : font === "sans" ? cssVar("--font-sans", "sans-serif") : giftFontFamily(font);

async function fontReady(font: string, text: string): Promise<void> {
  try {
    await Promise.race([document.fonts.load(font, text), new Promise((done) => setTimeout(done, 4000))]);
  } catch {
    // The browser draws with the next font of the stack.
  }
}

function widthOf(ctx: CanvasRenderingContext2D, text: string, spacing: number): number {
  return ctx.measureText(text).width + spacing * [...text].length;
}
function drawLine(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, spacing: number): void {
  if (!spacing) {
    ctx.fillText(text, x, y);
    return;
  }
  let at = x;
  for (const ch of text) {
    ctx.fillText(ch, at, y);
    at += ctx.measureText(ch).width + spacing;
  }
}
/** Lines as the browser wraps them: at spaces, and inside a word only when the word alone is too wide. */
function wrap(ctx: CanvasRenderingContext2D, text: string, max: number, spacing: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const joined = line ? `${line} ${word}` : word;
      if (widthOf(ctx, joined, spacing) <= max) {
        line = joined;
        continue;
      }
      if (line) lines.push(line);
      line = "";
      for (const ch of word) {
        if (line && widthOf(ctx, line + ch, spacing) > max) {
          lines.push(line);
          line = "";
        }
        line += ch;
      }
    }
    lines.push(line);
  }
  return lines;
}

async function drawLayer(ctx: CanvasRenderingContext2D, id: GiftLayerId, layer: GiftLayer, text: string): Promise<void> {
  if (!text) return;
  const px = (fittedGiftSize(layer, text) / 100) * W;
  const font = `${isSiteGiftFont(layer.font) ? WEIGHT[id] : 400} ${px}px ${family(layer.font)}`;
  await fontReady(font, text);
  ctx.save();
  ctx.font = font;
  ctx.textBaseline = "alphabetic";
  const spacing = id === "brand" ? 0.3 * px : 0;
  const plate = layer.plate === "none" ? null : PLATE[layer.plate];
  const padX = plate ? 0.6 * px : 0;
  const padY = plate ? 0.3 * px : 0;
  const boxW = (layer.w / 100) * W;
  const lines = wrap(ctx, text, Math.max(px, boxW - 2 * padX), spacing);
  const lineH = px * GIFT_LINE_HEIGHT;
  const textW = Math.min(boxW - 2 * padX, Math.max(...lines.map((l) => widthOf(ctx, l, spacing))));
  const blockW = textW + 2 * padX;
  const blockH = lines.length * lineH + 2 * padY;
  const left = (layer.x / 100) * W + (layer.align === "center" ? (boxW - blockW) / 2 : layer.align === "right" ? boxW - blockW : 0);
  // A fixed area holds its text in the middle; otherwise the text starts at the area's top.
  const top = (layer.y / 100) * H + (layer.h > 0 ? Math.max(0, ((layer.h / 100) * H - blockH) / 2) : 0);
  if (plate) {
    ctx.fillStyle = plate;
    ctx.beginPath();
    // Older browsers draw the backing with square corners.
    if (typeof ctx.roundRect === "function") ctx.roundRect(left, top, blockW, blockH, 0.5 * px);
    else ctx.rect(left, top, blockW, blockH);
    ctx.fill();
  } else {
    ctx.shadowColor = isLightColor(layer.color) ? "rgba(0, 0, 0, 0.45)" : "rgba(255, 255, 255, 0.6)";
    ctx.shadowBlur = 0.25 * px;
    ctx.shadowOffsetY = W / 500;
  }
  ctx.fillStyle = layer.color;
  const metrics = ctx.measureText("Hg");
  const ascent = metrics.fontBoundingBoxAscent || 0.8 * px;
  const descent = metrics.fontBoundingBoxDescent || 0.2 * px;
  lines.forEach((line, i) => {
    const w = widthOf(ctx, line, spacing);
    const x = left + padX + (layer.align === "center" ? (textW - w) / 2 : layer.align === "right" ? textW - w : 0);
    drawLine(ctx, line, x, top + padY + i * lineH + (lineH - ascent - descent) / 2 + ascent, spacing);
  });
  ctx.restore();
}

async function pictureOf(token: string, artwork?: Blob): Promise<HTMLImageElement> {
  let source = artwork;
  if (!source) {
    const response = await fetch(`/api/public/gift-card-image/${token}`, { cache: "no-store", referrerPolicy: "no-referrer" });
    if (!response.ok) throw new Error("picture");
    source = await response.blob();
  }
  const address = URL.createObjectURL(source);
  try {
    const img = new Image();
    img.src = address;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(address);
  }
}

/** The standard card without a picture: the site's gold gradient with the same three texts. */
async function drawStandard(ctx: CanvasRenderingContext2D, input: GiftImageInput): Promise<void> {
  const paint = cssVar("--primary-foreground", "#fff8ee");
  const gradient = ctx.createLinearGradient(0, 0, W, H);
  gradient.addColorStop(0, cssVar("--gold", "#e0b04a"));
  gradient.addColorStop(1, cssVar("--primary", "#7a3a2a"));
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.fillStyle = cssVar("--background", "#fffaf2");
  for (const [cx, cy, r, alpha] of [[W * 0.82, H * 0.18, W * 0.3, 0.15], [W * 0.25, H * 1.1, W * 0.35, 0.1]] as const) {
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  const em = W * 0.03;
  const pad = W * 0.07;
  const display = cssVar("--font-display", "serif");
  const sans = cssVar("--font-sans", "sans-serif");
  const fonts = {
    brand: `600 ${1.1 * em}px ${display}`, title: `600 ${1.5 * em}px ${display}`,
    amount: `600 ${2.6 * em}px ${display}`, word: `400 ${0.85 * em}px ${sans}`,
  };
  await Promise.all([fontReady(fonts.brand, "JOY"), fontReady(fonts.title, input.title), fontReady(fonts.amount, String(input.amount)), fontReady(fonts.word, input.creditsWord)]);
  ctx.fillStyle = paint;
  ctx.textBaseline = "alphabetic";
  ctx.font = fonts.brand;
  drawLine(ctx, "JOY", pad, pad + 1.1 * em, 0.3 * 1.1 * em);
  const bottom = H - pad;
  ctx.font = fonts.amount;
  ctx.fillText(String(input.amount), pad, bottom);
  const amountW = ctx.measureText(String(input.amount)).width;
  ctx.font = fonts.word;
  ctx.fillText(input.creditsWord, pad + amountW + 0.4 * em, bottom);
  ctx.font = fonts.title;
  const lines = wrap(ctx, input.title, W - 2 * pad, 0);
  const titleLine = 1.5 * em * 1.25;
  lines.forEach((line, i) => ctx.fillText(line, pad, bottom - 2.6 * em - 0.6 * em - (lines.length - 1 - i) * titleLine));
}

/** The gift's front side as a JPEG file. Throws when the picture or the canvas is unavailable. */
export async function renderGiftFrontImage(input: GiftImageInput): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  if (input.layout) {
    const img = await pictureOf(input.token, input.artwork);
    // The picture fills the card as on the site: scaled to cover it, centred.
    const scale = Math.max(W / img.naturalWidth, H / img.naturalHeight);
    const w = img.naturalWidth * scale;
    const h = img.naturalHeight * scale;
    ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
    const texts: Partial<Record<GiftLayerId, string>> = { brand: "JOY", title: input.title, amount: `${input.amount} ${input.creditsWord}` };
    for (const id of GIFT_LAYERS) {
      if (GIFT_LAYER_SIDE[id] === "front") await drawLayer(ctx, id, input.layout[id], texts[id] ?? "");
    }
  } else {
    await drawStandard(ctx, input);
  }
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.92));
  if (!blob) throw new Error("canvas");
  return new File([blob], GIFT_PICTURE_NAME, { type: "image/jpeg" });
}

export const GIFT_PICTURE_NAME = "joy-gift-card.jpg";

const bytesOf = (base64: string): Uint8Array => {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
};
async function base64Of(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

type PictureRule =
  | { mode: "browser" }
  | { mode: "store_first"; artwork: { base64: string; contentType: string } }
  | { mode: "server"; base64: string; contentType: string }
  | { mode: "held"; hold: HoldKind | null };

/** Thrown when the picture may not leave yet; `hold` says which customer message applies. */
export class GiftPictureHeld extends Error {
  constructor(readonly hold: HoldKind | null) {
    super("gift_picture_held");
  }
}

/**
 * The picture of a prepared gift that may be downloaded or sent. While AI content marking is
 * off the browser draws it, exactly as before. When it is on, the finished picture (artwork and
 * texts together) is saved on the server once, and the file that leaves is the one the server
 * releases: the marked copy when a marking is required. The decision is the server's.
 */
export async function giftPictureFile(
  deps: {
    rule: (args: { data: { id: string; stored: boolean } }) => Promise<PictureRule>;
    store: (args: { data: { id: string; imageBase64: string } }) => Promise<{ ok: boolean }>;
  },
  giftId: string,
  input: GiftImageInput,
): Promise<File> {
  let answer = await deps.rule({ data: { id: giftId, stored: false } });
  if (answer.mode === "browser") return renderGiftFrontImage(input);
  if (answer.mode === "store_first") {
    const drawn = await renderGiftFrontImage({ ...input, artwork: new Blob([bytesOf(answer.artwork.base64) as BlobPart], { type: answer.artwork.contentType }) });
    const saved = await deps.store({ data: { id: giftId, imageBase64: await base64Of(drawn) } });
    if (!saved.ok) throw new GiftPictureHeld(null);
    answer = await deps.rule({ data: { id: giftId, stored: true } });
  }
  if (answer.mode === "server") {
    return new File([bytesOf(answer.base64) as BlobPart], answer.contentType === "image/png" ? "joy-gift-card.png" : GIFT_PICTURE_NAME, { type: answer.contentType });
  }
  throw new GiftPictureHeld(answer.mode === "held" ? answer.hold : null);
}
