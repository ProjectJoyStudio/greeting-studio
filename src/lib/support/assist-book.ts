// Joint customer assistance for a Memory Book page: what the customer's open editor
// reports about the page, how a proposed change becomes the next page (through the
// editor's own limits), and how the operator's preview rebuilds the page from the report.
import { normalizeTextDesign, type CardTextDesign } from "@/lib/greeting-card/types";
import {
  MEMORY_BOOK_MAX_DECORATIONS_PER_PAGE, clampFrame, clampSlot, clampTextDesign, clampVideoFrame, defaultFrame, emptyPage, emptySlot,
  findLayout, readPlacedDecorations, type MemoryBookPage, type MemoryBookPageContent, type MemoryBookPhotoSlot,
} from "@/lib/memory-book/pages";
import { applyTextAssist, textAssistState } from "./assist";
import { assistJson, type AssistState, type AssistValue } from "./assist-model";

export const bookPrefix = (index: number): string => `p${index}.`;

/** The page the customer has open, as permitted fields plus what the preview needs to draw it. */
export function bookAssistState(page: MemoryBookPage, index: number): AssistState {
  const p = bookPrefix(index);
  return {
    ...textAssistState(page.text, page.textDesign, p),
    [`${p}layout`]: page.layout ?? "",
    [`${p}slots`]: JSON.stringify(page.slots.map(clampSlot)),
    [`${p}frame`]: JSON.stringify(clampFrame(page.frame ?? defaultFrame())),
    [`${p}decorations`]: JSON.stringify(page.decorations ?? []),
    [`${p}content`]: page.content,
    [`${p}video`]: page.videoMaterialId ?? "",
    [`${p}videoFrame`]: JSON.stringify(clampVideoFrame(page.videoFrame)),
    [`${p}hasBackground`]: Boolean(page.backgroundUrl),
  };
}

const slotOf = (raw: unknown): MemoryBookPhotoSlot | null => {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = r["materialId"];
  if (id !== null && typeof id !== "string") return null;
  return clampSlot({ materialId: id as string | null, offsetX: Number(r["offsetX"]), offsetY: Number(r["offsetY"]), scale: Number(r["scale"]) });
};

/**
 * The page after one permitted change, or null when the editor cannot take it. Only
 * arrangement: a photo must be one of the book's own photos, a decoration one the
 * library offers or the page already has. Nothing is uploaded, deleted or generated.
 */
export function nextBookPage(
  page: MemoryBookPage, kind: string, value: AssistValue,
  has: { photo: (id: string) => boolean; decoration: (id: string) => boolean },
): MemoryBookPage | null {
  if (kind === "layout") {
    const layout = findLayout(typeof value === "string" ? value : null);
    if (!layout) return null;
    return { ...page, content: "photos", layout: layout.id, slots: layout.areas.map((_, i) => page.slots[i] ?? emptySlot()) };
  }
  if (kind === "slots") {
    const layout = findLayout(page.layout);
    const parsed = assistJson(value);
    if (!layout || !Array.isArray(parsed) || parsed.length !== layout.areas.length) return null;
    const slots: MemoryBookPhotoSlot[] = [];
    for (const raw of parsed) {
      const slot = slotOf(raw);
      if (!slot || (slot.materialId !== null && !has.photo(slot.materialId))) return null;
      slots.push(slot);
    }
    return { ...page, content: "photos", slots };
  }
  if (kind === "frame") {
    const parsed = assistJson(value);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return { ...page, frame: clampFrame(parsed as Record<string, number>) };
  }
  if (kind === "decorations") {
    const parsed = assistJson(value);
    if (!Array.isArray(parsed) || parsed.length > MEMORY_BOOK_MAX_DECORATIONS_PER_PAGE) return null;
    const next = readPlacedDecorations(parsed);
    const already = new Set((page.decorations ?? []).map((d) => d.decorationId));
    if (next.length !== parsed.length || new Set(next.map((d) => d.id)).size !== next.length) return null;
    if (next.some((d) => !already.has(d.decorationId) && !has.decoration(d.decorationId))) return null;
    return { ...page, decorations: next };
  }
  let out: MemoryBookPage | null = null;
  const ok = applyTextAssist(kind, value, 4000, {
    text: (text) => { out = { ...page, text }; },
    design: (patch) => { out = { ...page, textDesign: clampTextDesign({ ...page.textDesign, ...patch }) }; },
  });
  return ok ? out : null;
}

/** The text look reported under a prefix ("" for cards, "p3." for a book page). */
export function designFromAssistState(state: AssistState, prefix = ""): CardTextDesign {
  const raw: Record<string, unknown> = {};
  for (const key of ["fontFamily", "fontSize", "color", "x", "y", "width", "align", "shadow", "outline", "outlineColor", "background", "backgroundColor", "backgroundOpacity"]) {
    const value = state[`${prefix}${key}`];
    if (value !== undefined) raw[key] = value;
  }
  return normalizeTextDesign(raw);
}

/** The Memory Book page the customer has open, or null when no page was reported. */
export function reportedBookPage(state: AssistState): MemoryBookPage | null {
  const first = Object.keys(state).find((name) => /^p(-1|\d{1,3})\.text$/.test(name));
  if (!first) return null;
  const index = Number(first.slice(1, first.indexOf(".")));
  const p = bookPrefix(index);
  const text = (name: string): string => { const v = state[`${p}${name}`]; return typeof v === "string" ? v : ""; };
  const slots = assistJson(text("slots"));
  const content = text("content");
  return {
    ...emptyPage(index),
    content: (["empty", "photos", "text", "video"].includes(content) ? content : "empty") as MemoryBookPageContent,
    layout: findLayout(text("layout"))?.id ?? null,
    slots: Array.isArray(slots) ? slots.map(slotOf).filter((slot): slot is MemoryBookPhotoSlot => slot !== null) : [],
    frame: clampFrame((assistJson(text("frame")) ?? defaultFrame()) as Record<string, number>),
    text: text("text"),
    textDesign: clampTextDesign(designFromAssistState(state, p)),
    videoMaterialId: text("video") || null,
    videoFrame: clampVideoFrame((assistJson(text("videoFrame")) ?? null) as Record<string, number> | null),
    decorations: readPlacedDecorations(assistJson(text("decorations")) ?? []),
  };
}
