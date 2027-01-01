import type { Lang } from "@/lib/i18n/types";

export const SHOWCASE_CATEGORIES = ["cards", "animated", "video", "memory-book"] as const;
export type WorkCategory = typeof SHOWCASE_CATEGORIES[number];
export interface ShowcaseWork {
  id: string;
  category: WorkCategory;
  title_translations: Partial<Record<Lang, string>>;
  content_type: string | null;
  published: boolean;
  sort_order: number;
  imageUrl: string | null;
  /** Optional cover picture of a video demonstration. */
  coverUrl: string | null;
  cover_file_name?: string | null;
  file_name?: string | null;
  source_kind?: "official" | "customer";
  permission_note?: string | null;
  permission_recorded_at?: string | null;
}
export const CATEGORY_LABELS: Record<WorkCategory, string> = {
  cards: "sc_cards", animated: "sc_animated", video: "sc_video", "memory-book": "sc_memory_book",
};
export const CATEGORY_DESTINATIONS = {
  cards: "/create-card", animated: "/live-cards", video: "/video-greeting", "memory-book": "/memory-book",
} as const;
export const CATEGORY_CREATE: Record<WorkCategory, string> = {
  cards: "sc_create_card", animated: "sc_create_animated", video: "sc_create_video", "memory-book": "sc_create_memory_book",
};
export function workTitle(work: ShowcaseWork, lang: Lang, fallback: string) {
  return work.title_translations[lang] || work.title_translations.en || fallback;
}
export function acceptsWorkMedia(category: WorkCategory, mime: string) {
  const image = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"].includes(mime);
  const video = ["video/mp4", "video/webm"].includes(mime);
  return category === "cards" ? image || video : category === "video" ? video : category === "animated" ? video || mime === "image/gif" || mime === "image/webp" : image || video;
}
/** A cover is a still picture shown in place of a video until the visitor opens it. */
export function acceptsCoverMedia(contentType: string | null | undefined, mime: string) {
  return !!contentType?.startsWith("video/") && ["image/jpeg", "image/png", "image/webp", "image/avif"].includes(mime);
}
