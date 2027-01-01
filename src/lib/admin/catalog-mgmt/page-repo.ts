import { supabase } from '@/integrations/supabase/client';
import { isSiteMediaR2 } from '@/lib/site-media/site-media';
import { catalogPage, type CatalogFilters, type CatalogStatistics } from './paging';
import { listBackgrounds, listVariants, readCatalogRows, rowToBackground, rowsToVariant, reverseSlugMap, getSignedUrl, type SlugIdMap } from './repo';
import type { Background, CardVariant } from './types';

export async function fetchCatalogPage(kind: 'background' | 'variant' | 'picker', page: number, filters: CatalogFilters) {
  const { data, error } = await supabase.rpc('admin_catalog_page', { _kind: kind, _page: page, _filters: filters });
  if (error) throw error;
  return catalogPage(data);
}
export async function fetchCatalogStatistics(): Promise<CatalogStatistics> {
  const { data, error } = await supabase.rpc('admin_catalog_statistics');
  if (error) throw error;
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('catalog_statistics_invalid');
  return data as unknown as CatalogStatistics;
}
export async function hydrateBackgrounds(ids: string[], full = false): Promise<Background[]> {
  if (!ids.length) return [];
  const records = await listBackgrounds(ids, full);
  const thumbIds = records.map(({ row }) => row.thumbnail_media_asset_id).filter((id): id is string => Boolean(id));
  const thumbnails = thumbIds.length ? await readCatalogRows((start, end) => supabase.from('media_assets').select('*').in('id', thumbIds).order('id').range(start, end)) : [];
  const thumbMap = new Map(thumbnails.map((a) => [a.id, a]));
  const rows = await Promise.all(records.map(async ({ row, asset }) => {
    const thumbnail = row.thumbnail_media_asset_id ? thumbMap.get(row.thumbnail_media_asset_id) : undefined;
    let url: string | null = null;
    if (full && asset) url = await getSignedUrl(asset.storage_bucket, asset.storage_path);
    else if (thumbnail) url = await getSignedUrl(thumbnail.storage_bucket, thumbnail.storage_path);
    else if (asset && !isSiteMediaR2(asset.storage_bucket, asset.storage_path)) {
      const { data, error } = await supabase.storage.from(asset.storage_bucket).createSignedUrl(asset.storage_path, 3600, { transform: { width: 320, height: 400, resize: 'contain', quality: 70 } });
      if (!error) url = data?.signedUrl ?? null;
    }
    // Never download an original R2 image just to show a list thumbnail.
    return rowToBackground(row, asset, url);
  }));
  const byId = new Map(rows.map((b) => [b.id, b]));
  return ids.map((id) => byId.get(id)).filter((b): b is Background => Boolean(b));
}
export async function hydrateVariants(ids: string[], maps: SlugIdMap, full = false): Promise<CardVariant[]> {
  if (!ids.length) return [];
  const data = await listVariants(ids, full);
  const slugs = reverseSlugMap(maps);
  const junction = <T extends { card_variant_id: string }>(rows: T[], id: string, key: keyof T) => rows.filter((r) => r.card_variant_id === id).map((r) => r[key] as string);
  const variants = data.variants.map((v) => rowsToVariant(v, slugs,
    junction(data.junctions.additional_occasions,v.id,'occasion_id'), junction(data.junctions.recipients,v.id,'recipient_id'), junction(data.junctions.categories,v.id,'category_id'), junction(data.junctions.tags,v.id,'tag_id'), junction(data.junctions.visual_objects,v.id,'visual_object_id'), junction(data.junctions.themes,v.id,'theme_id'), junction(data.junctions.seasons,v.id,'season_id'), data.translations.filter((r) => r.card_variant_id === v.id),data.textDesigns.filter((r) => r.card_variant_id === v.id)));
  const byId = new Map(variants.map((v) => [v.id,v]));
  return ids.map((id) => byId.get(id)).filter((v): v is CardVariant => Boolean(v));
}
