// Client-safe shapes of the editable templates of the free "Create Your Own Card" editor.
import type { Lang } from "@/lib/i18n/types";

export const TEMPLATE_LANGS: readonly Lang[] = ["en", "ru", "uk", "pl", "de", "fr"];
export type TemplateNames = Record<Lang, string>;
export type TemplateStatus = "draft" | "published" | "hidden";
export const TEMPLATE_STATUSES: readonly TemplateStatus[] = ["draft", "published", "hidden"];
export const TEMPLATE_PAGE_SIZE = 20;
export const PUBLIC_TEMPLATE_PAGE_SIZE = 24;
export const TEMPLATE_MAX_BYTES = 10 * 1024 * 1024;
export const TEMPLATE_TYPES = ["image/jpeg", "image/png", "image/webp"];

export interface AdminTemplate {
  id: string;
  names: TemplateNames;
  sourceLanguage: Lang;
  categoryId: string | null;
  displayOrder: number;
  status: TemplateStatus;
  allowDownloading: boolean;
  allowSharing: boolean;
  hasImage: boolean;
  width: number | null;
  height: number | null;
  /** A prepared lightweight thumbnail only; the original is never loaded for a list. */
  thumbUrl: string | null;
  updatedAt: string;
}
export interface AdminTemplatePage { total: number; page: number; rows: AdminTemplate[] }

export interface PublicTemplate {
  id: string;
  names: TemplateNames;
  width: number;
  height: number;
  thumbUrl: string | null;
  imageUrl: string | null;
}
export interface PublicTemplatePage { templates: PublicTemplate[]; next: number | null; categories: string[] }

export type DeliveryAnswer = { allowed: boolean; reason: string | null };
export interface EditorTemplate {
  id: string;
  names: TemplateNames;
  width: number;
  height: number;
  imageUrl: string;
  /** Identifies the exact stored picture; a delivery is refused when it changed meanwhile. */
  sourceKey: string;
  download: DeliveryAnswer;
  share: DeliveryAnswer;
}
export type TemplateDelivery =
  | { mode: "browser"; sourceKey: string }
  | { mode: "held"; hold: import("@/lib/content-marking/hold").HoldKind | null; reason?: string };

export function templateName(names: Partial<TemplateNames>, lang: Lang): string {
  return names[lang] || names.en || TEMPLATE_LANGS.map((l) => names[l]).find(Boolean) || "";
}
export function emptyNames(): TemplateNames { return { en: "", ru: "", uk: "", pl: "", de: "", fr: "" }; }

/** Pages as one list in server order; a template already shown is never repeated. */
export function mergeTemplatePages(pages: { templates: PublicTemplate[] }[]): PublicTemplate[] {
  const seen = new Set<string>();
  const out: PublicTemplate[] = [];
  for (const page of pages) for (const item of page.templates) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}
