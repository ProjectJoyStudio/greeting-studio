// What lies under the visible AI icon of a composed Memory Book page (order 30.3).
// A page gets ONE icon (see ai-disclosure.server.ts). Its colour follows what is really under
// it. Order 32: everything on the page counts — the page text, the decorations, the video window
// (frames spread over the film), the photos of the composition and the page's background — and
// the icon has the appearance saved in the administration. The same description is used by the
// book (preview, recipient viewing, offline package) and by the page editor, so the icon looks
// the same everywhere. Client-safe. Nothing here changes a page or a file.
import { iconStyleFor, safeMarkLook, SAFE_ICON_TONE, type IconStyle, type IconTone } from "@/lib/content-marking/icon";
import { measureMarkTone, textMarkLayer, type MarkLayer } from "@/lib/content-marking/mark-tone";
import { clampFrame, clampVideoFrame, findLayout, type MemoryBookAiDisclosure, type MemoryBookPage } from "./pages";

/** A book page is always three wide and four high. */
export const BOOK_PAGE_ASPECT = 3 / 4;

/** The one icon of a composed page: always the basic official icon, in the saved appearance. */
export const pageMarkStyle = (disclosure: MemoryBookAiDisclosure | null | undefined): IconStyle => iconStyleFor(safeMarkLook(disclosure?.look), "general");

/** What lies on one page, top layers first. */
export function pageMarkLayers(input: {
  page: MemoryBookPage | null;
  backgroundUrl: string | null;
  /** The picture of one photo of the book, or null when it is not there. */
  photoUrl: (materialId: string) => string | null;
  /** The film of the page's video window, when the caller has it. */
  videoUrl?: (materialId: string) => string | null;
  /** The picture of a library decoration, when the caller has the library. */
  decorationUrl?: (decorationId: string) => string | null;
}): MarkLayer[] {
  const layers: MarkLayer[] = [];
  const page = input.page;
  if (page) {
    // The page text lies over everything else on the page.
    const words = typeof page.text === "string" && page.textDesign ? textMarkLayer(page.text, page.textDesign, BOOK_PAGE_ASPECT) : null;
    if (words) layers.push(words);
    // Decorations: a picture with transparent parts, or one flat colour when it was recoloured.
    // Their height follows the file; a square is assumed, which is what most decorations are.
    for (const item of [...(page.decorations ?? [])].reverse()) {
      const url = input.decorationUrl?.(item.decorationId) ?? null;
      if (!url && !item.color) continue;
      const w = item.size / 100;
      const h = w * BOOK_PAGE_ASPECT;
      const box = { x: item.x / 100 - w / 2, y: item.y / 100 - h / 2, w, h };
      layers.push(item.color ? { url: "", colour: item.color, partial: true, box } : { url: url ?? "", partial: true, box });
    }
    if (page.videoMaterialId) {
      const video = clampVideoFrame(page.videoFrame);
      // A video window: frames spread over the film decide one colour for its whole length.
      // Without the film (or when its pixels cannot be read) the icon keeps its safe colour.
      layers.push({ url: "", video: input.videoUrl?.(page.videoMaterialId) ?? "", box: { x: video.x / 100, y: video.y / 100, w: video.width / 100, h: video.height / 100 } });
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

/**
 * The colour used while the background is not analysed yet, or cannot be: the black disc with
 * white letters, which stays readable on light and on dark pages alike.
 */
export const pageMarkFallback = (_layers?: readonly MarkLayer[]): IconTone => SAFE_ICON_TONE;

interface PackagedBook {
  pages?: Record<string, MemoryBookPage>;
  materials?: Array<{ id: string; url: string; kind?: string }>;
  library?: Array<{ id: string; url: string | null }>;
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
    const style = pageMarkStyle(book.aiDisclosure);
    // A fixed colour chosen in the administration needs no measuring.
    if (style.tone !== "auto") return dataJson;
    const decorations = new Map((book.library ?? []).map((d) => [d.id, d.url]));
    const tones: Record<string, IconTone> = {};
    for (const index of shown) {
      const page = book.pages?.[String(index)] ?? null;
      const background = index === 0 ? book.coverUrl : index === -1 ? book.backCoverUrl : (page?.backgroundUrl ?? book.leafBackgroundUrl);
      const layers = pageMarkLayers({
        page, backgroundUrl: link(background), photoUrl: (id) => link(photos.get(id)), videoUrl: (id) => link(photos.get(id)),
        decorationUrl: (id) => { const url = decorations.get(id); return url && !url.startsWith("__") ? link(url) : null; },
      });
      const tone = await measureMarkTone(layers, BOOK_PAGE_ASPECT, null, style);
      if (tone === "black" || tone === "white") tones[String(index)] = tone;
    }
    if (Object.keys(tones).length === 0) return dataJson;
    return JSON.stringify({ ...book, aiDisclosure: { ...book.aiDisclosure, tones } });
  } catch {
    return dataJson;
  }
}
