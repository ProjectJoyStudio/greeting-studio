import type { Json } from '@/integrations/supabase/types';
export const CATALOG_PAGE_SIZE = 20;
export type CatalogFilters = { q?: string; occasion?: string; recipient?: string; category?: string; style?: string; mood?: string; obj?: string; orientation?: string; langFilter?: string; status?: string; sort?: string; flagNew?: boolean; flagPop?: boolean; flagRec?: boolean; missingLang?: string; fieldFilter?: string; missing?: boolean; statuses?: string[] };
export type CatalogSearch = CatalogFilters & { page?: number; backgroundId?: string };
export type CatalogPage = { ids: string[]; total: number; page: number };
export type CatalogStatistics = { totalBackgrounds: number; totalVariants: number; publishedN: number; draftsN: number; hiddenN: number; missingTr: number; noKeywords: number; bgNoVariant: number; usage: Record<string, number>; byOccasion: [string, number][]; byRecipient: [string, number][]; languages: Record<string, { complete: number; partial: number; missing: number }>; recentIds: string[]; reused: { id: string; n: number }[] };
export function catalogSearch(value: Record<string, unknown>): CatalogSearch {
  const out: CatalogSearch = {};
  for (const key of ['q','occasion','recipient','category','style','mood','obj','orientation','langFilter','status','sort','missingLang','fieldFilter','backgroundId'] as const) {
    if (typeof value[key] === 'string' && value[key]) out[key] = value[key];
  }
  for (const key of ['flagNew','flagPop','flagRec'] as const) if (value[key] === true) out[key] = true;
  if (typeof value['page'] === 'number' && Number.isFinite(value['page'])) out.page = Math.max(1, Math.min(2147483647, Math.floor(value['page'])));
  return out;
}
export function catalogPage(value: Json): CatalogPage {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('catalog_page_invalid');
  if (!Array.isArray(value['ids']) || typeof value['total'] !== 'number' || typeof value['page'] !== 'number') throw new Error('catalog_page_invalid');
  return value as unknown as CatalogPage;
}
