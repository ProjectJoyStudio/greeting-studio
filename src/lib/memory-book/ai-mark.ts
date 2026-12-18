// What lies under the visible AI icon of a composed Memory Book page (order 30.3).
// A page gets ONE icon (see ai-disclosure.server.ts). Its colour follows the picture that is
// really under it: a photo of the composition when one reaches into that corner, otherwise the
// page's background. The same description is used by the book (preview, recipient viewing,
// offline package) and by the page editor, so the icon looks the same everywhere.
// Client-safe. Nothing here changes a page or a file.
import type { IconTone } from "@/lib/content-marking/icon";
import { measureMarkTone, type MarkLayer } from "@/lib/content-marking/mark-tone";
import { clampFrame, clampVideoFrame, findLayout, type MemoryBookAiDisclosure, type MemoryBookPage } from "./pages";

/** A book page is always three wide and four high. */
export const BOOK_PAGE_ASPECT = 3 / 4;

/** The pictures of one page, top layers first. Decorations and text are not counted. */
export function pageMarkLayers(input: {
  page: MemoryBookPage | null;
  backgroundUrl: string | null;
  /** The picture of one photo of the book, or null when it is not there. */
  photoUrl: (materialId: string) => string | null;
}): MarkLayer[] {
  const layers: MarkLayer[] = [];
  const page = input.page;
  if (page) {
    if (page.videoMaterialId) {
      const video = clampVideoFrame(page.videoFrame);
      // A video window: its picture cannot be read, so the icon keeps its fallback colour there.
      layers.push({ url: "", box: { x: video.x / 100, y: video.y / 100, w: video.width / 100, h: video.height / 100 } });
    }
    const layout = findLayout(page.layout);
    if (layout) {
      const frame = clampFrame(page.frame);
      for (let i = layout.areas.length - 1; i >= 0; i--) {
        const area = layout.areas[i];
        const slot = page.slots[i];
        const url = slot?.materialId ? input.photoUrl(slot.materialId) : null;
        if (!area || !slot || !url) continue;
        // The whole composition is moved and resized around the middle of the page.
        const w = (area.width / 100) * frame.scale;
        const h = (area.height / 100) * frame.scale;
        const cx = 0.5 + ((area.left + area.width / 2) / 100 - 0.5) * frame.scale + frame.x / 100;
        const cy = 0.5 + ((area.top + area.height / 2) / 100 - 0.5) * frame.scale + frame.y / 100;
        layers.push({ url, box: { x: cx - w / 2, y: cy - h / 2, w, h }, shiftX: slot.offsetX, shiftY: slot.offsetY, zoom: slot.scale });
      }
    }
  }
  if (input.backgroundUrl) layers.push({ url: input.backgroundUrl, box: { x: 0, y: 0, w: 1, h: 1 } });
  return layers;
}

/** The colour used while the pixels are not read yet, or cannot be read. */
export const pageMarkFallback = (layers: readonly MarkLayer[]): IconTone => (layers.some((l) => l.url) ? "white" : "black");

interface PackagedBook {
  pages?: Record<string, MemoryBookPage>;
  materials?: Array<{ id: string; url: string }>;
  coverUrl?: string | null;
  backCoverUrl?: string | null;
  leafBackgroundUrl?: string | null;
  aiDisclosure?: MemoryBookAiDisclosure | null;
}

/**
 * The offline package: a book opened from a local folder cannot read its own pictures, so the
 * icon colour of every disclosed page is measured while the package is being built (from the
 * same files that go into it) and saved with the book data. `remote` answers the temporary read
 * link of a packaged file. A colour that cannot be measured is simply left out; the package is
 * never held up by it.
 */
export async function withPackagedMarkTones(dataJson: string, remote: (localUrl: string) => string | null): Promise<string> {
  try {
    const book = JSON.parse(dataJson) as PackagedBook;
    const shown = book.aiDisclosure?.pages;
    if (!book.aiDisclosure || !Array.isArray(shown) || shown.length === 0) return dataJson;
    const photos = new Map((book.materials ?? []).map((m) => [m.id, m.url]));
    const link = (local: string | null | undefined): string | null => (local ? remote(local) : null);
    const tones: Record<string, IconTone> = {};
    for (const index of shown) {
      const page = book.pages?.[String(index)] ?? null;
      const background = index === 0 ? book.coverUrl : index === -1 ? book.backCoverUrl : (page?.backgroundUrl ?? book.leafBackgroundUrl);
      const layers = pageMarkLayers({ page, backgroundUrl: link(background), photoUrl: (id) => link(photos.get(id)) });
      const tone = await measureMarkTone(layers, BOOK_PAGE_ASPECT);
      if (tone === "black" || tone === "white") tones[String(index)] = tone;
    }
    if (Object.keys(tones).length === 0) return dataJson;
    return JSON.stringify({ ...book, aiDisclosure: { ...book.aiDisclosure, tones } });
  } catch {
    return dataJson;
  }
}
