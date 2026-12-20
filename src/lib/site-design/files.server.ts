// Website Design Studio files: validation of picture bytes and the one way a
// studio file is written, read and signed. New files live only under system/
// in the working area (R2); recordPrimary persists the automatic B2 backup job.
import type { StorageState } from "./model";

export interface ImageInfo { type: "png" | "webp" | "jpeg"; mime: string; width: number; height: number; hasAlpha: boolean }

const u32 = (b: Uint8Array, at: number): number => (((b[at] ?? 0) << 24) | ((b[at + 1] ?? 0) << 16) | ((b[at + 2] ?? 0) << 8) | (b[at + 3] ?? 0)) >>> 0;
const tag = (b: Uint8Array, at: number): string => String.fromCharCode(b[at] ?? 0, b[at + 1] ?? 0, b[at + 2] ?? 0, b[at + 3] ?? 0);

/** Reads the real format from the file's own bytes; a file name or declared type is never trusted. */
export function inspectImage(b: Uint8Array): ImageInfo | null {
  const dims = (type: ImageInfo["type"], mime: string, width: number, height: number, hasAlpha: boolean): ImageInfo | null =>
    width > 0 && height > 0 && width <= 12_000 && height <= 12_000 ? { type, mime, width, height, hasAlpha } : null;
  // PNG
  if (b.length > 33 && u32(b, 0) === 0x89504e47 && u32(b, 4) === 0x0d0a1a0a && tag(b, 12) === "IHDR") {
    const colorType = b[25] ?? 0;
    let alpha = colorType === 4 || colorType === 6;
    // A palette or greyscale picture is transparent only with a tRNS chunk before the pixels.
    for (let at = 8; !alpha && at + 12 <= b.length;) {
      const name = tag(b, at + 4);
      if (name === "tRNS") alpha = true;
      if (name === "IDAT" || name === "IEND") break;
      at += 12 + u32(b, at);
    }
    return dims("png", "image/png", u32(b, 16), u32(b, 20), alpha);
  }
  // WebP
  if (b.length > 30 && tag(b, 0) === "RIFF" && tag(b, 8) === "WEBP") {
    const chunk = tag(b, 12);
    if (chunk === "VP8X") {
      const w = 1 + ((b[24] ?? 0) | ((b[25] ?? 0) << 8) | ((b[26] ?? 0) << 16));
      const h = 1 + ((b[27] ?? 0) | ((b[28] ?? 0) << 8) | ((b[29] ?? 0) << 16));
      return dims("webp", "image/webp", w, h, ((b[20] ?? 0) & 0x10) !== 0);
    }
    if (chunk === "VP8L" && b[20] === 0x2f) {
      const v = ((b[21] ?? 0) | ((b[22] ?? 0) << 8) | ((b[23] ?? 0) << 16) | ((b[24] ?? 0) << 24)) >>> 0;
      return dims("webp", "image/webp", (v & 0x3fff) + 1, ((v >>> 14) & 0x3fff) + 1, ((v >>> 28) & 1) === 1);
    }
    if (chunk === "VP8 " && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) {
      return dims("webp", "image/webp", ((b[26] ?? 0) | ((b[27] ?? 0) << 8)) & 0x3fff, ((b[28] ?? 0) | ((b[29] ?? 0) << 8)) & 0x3fff, false);
    }
    return null;
  }
  // JPEG (backgrounds only): the size sits in the first start-of-frame segment.
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    for (let at = 2; at + 9 < b.length;) {
      if (b[at] !== 0xff) return null;
      const marker = b[at + 1] ?? 0;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return dims("jpeg", "image/jpeg", ((b[at + 7] ?? 0) << 8) | (b[at + 8] ?? 0), ((b[at + 5] ?? 0) << 8) | (b[at + 6] ?? 0), false);
      }
      at += 2 + (((b[at + 2] ?? 0) << 8) | (b[at + 3] ?? 0));
    }
  }
  return null;
}

export const SVG_MAX_BYTES = 512 * 1024;

/**
 * Accepts a vector decoration only when it is a self-contained drawing: no
 * scripts, event handlers, embedded documents or references to other files.
 * Decorations are shown as pictures and colour masks, which run nothing, and
 * this check keeps the stored file harmless when opened on its own too.
 * Returns the drawing's own size when it states one.
 */
export function inspectSvg(bytes: Uint8Array): { width: number | null; height: number | null } | null {
  if (bytes.byteLength < 20 || bytes.byteLength > SVG_MAX_BYTES) return null;
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return null; }
  const body = text.replace(/^\uFEFF/, "").replace(/<\?xml[\s\S]*?\?>/i, "").replace(/<!--[\s\S]*?-->/g, "").replace(/<!DOCTYPE[^>[]*>/i, "").trim();
  const open = /^<svg\b[^>]*>/i.exec(body);
  if (!open || !/<\/svg>$/i.test(body)) return null;
  if (/<!ENTITY|<!DOCTYPE|<script\b|<foreignObject\b|<iframe\b|<object\b|<embed\b|<link\b|<meta\b|<audio\b|<video\b|@import|\son[a-z]+\s*=|javascript:/i.test(body)) return null;
  for (const m of body.matchAll(/(?:href|src)\s*=\s*(["'])([\s\S]*?)\1/gi)) {
    const target = (m[2] ?? "").trim();
    if (target && !target.startsWith("#") && !/^data:image\/(png|jpeg|webp|gif);base64,/i.test(target)) return null;
  }
  for (const m of body.matchAll(/url\(\s*["']?\s*([^"')\s]*)/gi)) {
    if (!(m[1] ?? "").startsWith("#")) return null;
  }
  const tag = open[0];
  const px = (name: string): number | null => {
    const found = new RegExp(`\\s${name}\\s*=\\s*["']\\s*([0-9.]+)\\s*(?:px)?\\s*["']`, "i").exec(tag);
    const n = found ? Number(found[1]) : Number.NaN;
    return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
  };
  const box = (/\sviewBox\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1] ?? "").trim().split(/[\s,]+/).map(Number);
  const boxed = box.length === 4 && box.every(Number.isFinite) && (box[2] ?? 0) > 0 && (box[3] ?? 0) > 0;
  return { width: px("width") ?? (boxed ? Math.round(box[2] ?? 0) : null), height: px("height") ?? (boxed ? Math.round(box[3] ?? 0) : null) };
}

export function bytesOfBase64(value: string, maxBytes: number): Uint8Array {
  if (!value || value.length > Math.ceil(maxBytes / 3) * 4 + 8) throw new Error("too_large");
  let binary: string;
  try { binary = atob(value); } catch { throw new Error("bad_image"); }
  if (binary.length > maxBytes) throw new Error("too_large");
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function base64OfBytes(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 32768) binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
  return btoa(binary);
}

/**
 * Writes ONE new system file, proves it is in the working area and records it
 * (which persists the B2 backup job). An existing address is never overwritten.
 */
export async function storeSystemFile(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
  if (!/^system\/(decorations|site-design|gift-cards|charity)\/[A-Za-z0-9/_.-]+$/.test(key) || key.includes("..")) throw new Error("bad_request");
  const { storageFor } = await import("@/lib/storage/registry.server");
  const primary = storageFor("primary");
  if (!primary) throw new Error("storage_unavailable");
  let written = false;
  try {
    if (await primary.head(key)) throw new Error("conflict");
    written = await primary.put(key, bytes as unknown as BodyInit, contentType);
  } catch (err) {
    if (err instanceof Error && err.message === "conflict") throw err;
    throw new Error("storage_unavailable");
  }
  if (!written) throw new Error("storage_unavailable");
  const { recordPrimary } = await import("@/lib/storage/backup.server");
  let recorded = false;
  try { recorded = await recordPrimary(key); } catch { recorded = false; }
  if (!recorded) throw new Error("storage_unverified");
  // Wake the existing durable queue; the scheduler owns the B2 copy and its retries.
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await (supabaseAdmin as unknown as { rpc: (fn: string) => Promise<unknown> }).rpc("dispatch_memory_book_backups");
  } catch { /* the scheduler still drains the queue */ }
}

/** Accounting documents have their own private folder; nothing outside Accounting may read or sign it. */
const isAccountingFile = (path: string): boolean => path.startsWith("system/accounting/");

export async function readStoredFile(bucket: string, path: string): Promise<Uint8Array | null> {
  if (!bucket || !path || isAccountingFile(path)) return null;
  if (bucket === "r2") {
    const { storageFor } = await import("@/lib/storage/registry.server");
    return (await storageFor("primary")?.getBytes(path)) ?? null;
  }
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin.storage.from(bucket).download(path);
  return data ? new Uint8Array(await data.arrayBuffer()) : null;
}

/** True only when the working area answers that the file is there (older storage is not checked). */
export async function storedFilePresent(bucket: string, path: string): Promise<boolean> {
  if (bucket !== "r2") return true;
  try {
    const { storageFor } = await import("@/lib/storage/registry.server");
    return Boolean(await storageFor("primary")?.head(path));
  } catch {
    return false;
  }
}

/** Short-lived read addresses for many files; the storage mode is read once. */
export async function signFiles(files: Array<{ bucket: string; path: string }>, seconds: number): Promise<(string | null)[]> {
  if (!files.length) return [];
  const { readPlatformState } = await import("@/lib/storage/platform-state.server");
  const normal = (await readPlatformState()).mode === "normal";
  const { storageFor } = await import("@/lib/storage/registry.server");
  const primary = storageFor("primary");
  const { memoryBookFileUrl } = await import("@/lib/memory-book/storage.server");
  return Promise.all(files.map(async (f) => {
    try {
      if (isAccountingFile(f.path)) return null;
      if (f.bucket === "r2" && normal && f.path.startsWith("system/")) return (await primary?.signedReadUrl(f.path, seconds)) ?? null;
      return await memoryBookFileUrl(f.bucket, f.path, seconds);
    } catch {
      return null;
    }
  }));
}

/** What the placement records say about each file. Nothing is checked at the providers here. */
export async function storageStates(files: Array<{ bucket: string; path: string }>): Promise<StorageState[]> {
  const keys = files.filter((f) => f.bucket === "r2").map((f) => f.path);
  const rows: Array<{ object_key: string; role: string; status: string; checksum: string | null }> = [];
  if (keys.length) {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin.from("storage_placements").select("object_key, role, status, checksum").in("object_key", keys);
    rows.push(...((data ?? []) as typeof rows));
  }
  const { systemChecksumsMatch } = await import("@/lib/storage/system-backup.server");
  return files.map((f) => {
    if (f.bucket !== "r2") return { primary: "legacy", backup: "legacy" };
    const mine = rows.filter((r) => r.object_key === f.path);
    const primary = mine.find((r) => r.role === "primary");
    const backup = mine.find((r) => r.role === "backup");
    return {
      primary: !primary ? "unknown" : primary.status === "present" ? "present" : "failed",
      backup: !backup ? "none"
        : backup.status === "present" && systemChecksumsMatch(primary?.checksum, backup.checksum) ? "verified"
        : backup.status === "failed" ? "failed" : "pending",
    };
  });
}

/**
 * Looks at the pixels of an ordinary PNG (8-bit RGBA, not interlaced — what a
 * browser canvas writes) and says whether any pixel is really see-through.
 * A PNG saved from a canvas always has an alpha channel, so the channel alone
 * proves nothing. "unknown" = a kind of file this check does not read.
 */
export async function pngAlphaContent(b: Uint8Array): Promise<"transparent" | "opaque" | "unknown"> {
  try {
    if (b.length < 45 || u32(b, 0) !== 0x89504e47 || tag(b, 12) !== "IHDR") return "unknown";
    const width = u32(b, 16);
    const height = u32(b, 20);
    // Bit depth 8, colour type 6 (RGBA), no interlace.
    if (b[24] !== 8 || b[25] !== 6 || b[28] !== 0 || width <= 0 || height <= 0) return "unknown";
    const chunks: Uint8Array[] = [];
    for (let at = 8; at + 12 <= b.length;) {
      const length = u32(b, at);
      const name = tag(b, at + 4);
      if (name === "IDAT") chunks.push(b.subarray(at + 8, at + 8 + length));
      if (name === "IEND") break;
      at += 12 + length;
    }
    if (!chunks.length) return "unknown";
    const stream = new Blob(chunks as unknown as BlobPart[]).stream().pipeThrough(new DecompressionStream("deflate"));
    const reader = stream.getReader();
    const stride = 1 + width * 4;
    // Only the alpha channel is rebuilt: each PNG filter predicts a byte from the same channel of its neighbours.
    let previous = new Uint8Array(width);
    let current = new Uint8Array(width);
    let filter = 0;
    let column = 0;
    let rows = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      for (let i = 0; i < value.length; i += 1) {
        if (column === 0) { filter = value[i] ?? 0; column = 1; continue; }
        const offset = column - 1;
        if (offset % 4 === 3) {
          const x = offset >> 2;
          const left = x > 0 ? current[x - 1] ?? 0 : 0;
          const up = previous[x] ?? 0;
          const upLeft = x > 0 ? previous[x - 1] ?? 0 : 0;
          let predicted = 0;
          if (filter === 1) predicted = left;
          else if (filter === 2) predicted = up;
          else if (filter === 3) predicted = (left + up) >> 1;
          else if (filter === 4) {
            const p = left + up - upLeft;
            const pa = Math.abs(p - left);
            const pb = Math.abs(p - up);
            const pc = Math.abs(p - upLeft);
            predicted = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
          } else if (filter !== 0) { await reader.cancel(); return "unknown"; }
          const alpha = ((value[i] ?? 0) + predicted) & 0xff;
          if (alpha < 250) { await reader.cancel(); return "transparent"; }
          current[x] = alpha;
        }
        column += 1;
        if (column === stride) {
          column = 0;
          rows += 1;
          const swap = previous; previous = current; current = swap;
        }
      }
    }
    return rows === height ? "opaque" : "unknown";
  } catch {
    return "unknown";
  }
}
