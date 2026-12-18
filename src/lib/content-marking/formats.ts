// File formats the marking system knows, recognized from the file's own first bytes
// (never from a name or a declared content type).
import type { Media } from "./model";

export type FileFormat =
  | "jpeg" | "png" | "webp" | "gif" | "svg"
  | "mp4" | "mov" | "webm"
  | "wav" | "mp3" | "flac" | "ogg" | "m4a"
  | "unknown";

const ascii = (b: Uint8Array, at: number, n: number): string => {
  let s = "";
  for (let i = at; i < at + n && i < b.length; i++) s += String.fromCharCode(b[i] ?? 0);
  return s;
};

export function sniffFormat(b: Uint8Array): FileFormat {
  if (b.length < 12) return "unknown";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b[0] === 0x89 && ascii(b, 1, 3) === "PNG") return "png";
  const head = ascii(b, 0, 4);
  if (head === "RIFF") {
    const kind = ascii(b, 8, 4);
    return kind === "WEBP" ? "webp" : kind === "WAVE" ? "wav" : "unknown";
  }
  if (ascii(b, 4, 4) === "ftyp") {
    const brand = ascii(b, 8, 4);
    if (brand === "qt  ") return "mov";
    if (brand === "M4A " || brand === "M4B ") return "m4a";
    return "mp4";
  }
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "webm";
  if (head === "fLaC") return "flac";
  if (head === "OggS") return "ogg";
  if (head === "GIF8") return "gif";
  if (ascii(b, 0, 3) === "ID3" || (b[0] === 0xff && ((b[1] ?? 0) & 0xe0) === 0xe0)) return "mp3";
  const text = ascii(b, 0, Math.min(b.length, 512)).trimStart().toLowerCase();
  if (text.startsWith("<svg") || (text.startsWith("<?xml") && text.includes("<svg"))) return "svg";
  return "unknown";
}

export function mediaOfFormat(format: FileFormat): Media {
  switch (format) {
    case "jpeg": case "png": case "webp": case "gif": case "svg": return "image";
    case "mp4": case "mov": case "webm": return "video";
    case "wav": case "mp3": case "flac": case "ogg": case "m4a": return "audio";
    default: return "other";
  }
}

// Formats whose C2PA manifest this server can locate inside the file.
export const C2PA_READABLE: readonly FileFormat[] = ["jpeg", "png", "webp", "wav", "mp3", "mp4", "mov", "m4a"];
// Formats that cannot store a C2PA manifest at all.
export const C2PA_IMPOSSIBLE: readonly FileFormat[] = ["webm", "ogg"];
