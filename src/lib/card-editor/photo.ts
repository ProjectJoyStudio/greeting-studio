// Browser-only preparation. No upload or provider call; keep only a resized copy.
import { optimizeImage } from "@/lib/personal-video/photo-tools";
import { loadImage } from "./render";

/** A byte budget, not a photo-count limit. Heap pressure is checked where exposed. */
export function requirePhotoMemory(retainedBytes: number, temporaryBytes: number): void {
  const device = navigator as Navigator & { deviceMemory?: number };
  const memory = (performance as Performance & {
    memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number };
  }).memory;
  const budget = Math.min(256, Math.max(32, (device.deviceMemory ?? 2) * 32)) * 1024 * 1024;
  if (retainedBytes + temporaryBytes > budget ||
    (memory && memory.usedJSHeapSize + temporaryBytes > memory.jsHeapSizeLimit * 0.8)) {
    throw new Error("photo_resources");
  }
}

export async function prepareEditorPhoto(source: HTMLImageElement, jpeg: boolean): Promise<HTMLImageElement> {
  // Reuse the existing proportional browser optimization for opaque JPEG photos.
  // Keep transparency for other formats instead of flattening them into JPEG.
  if (jpeg) {
    const optimized = await optimizeImage(source, 2048);
    return loadImage(`data:${optimized.contentType};base64,${optimized.base64}`, false);
  }
  const scale = Math.min(1, 2048 / Math.max(source.naturalWidth, source.naturalHeight));
  const canvas = document.createElement("canvas");
  let url: string | null = null;
  try {
    canvas.width = Math.max(1, Math.round(source.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(source.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("photo_resources");
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
      (value) => value ? resolve(value) : reject(new Error("photo_resources")), "image/png",
    ));
    url = URL.createObjectURL(blob);
    return await loadImage(url, false);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    if (url) URL.revokeObjectURL(url);
  }
}