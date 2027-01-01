import type { Lang } from '@/lib/i18n';
import type { Json } from '@/integrations/supabase/types';
export type PublicGroup = { id: string; slug: string; active: boolean; order: number; names: Partial<Record<Lang, string>>; members: string[] };
export type PublicOccasion = { id: string; slug: string; visible: boolean; active: boolean; names: Partial<Record<Lang, string>> };
export type PublicTaxonomy = { groups: PublicGroup[]; occasions: PublicOccasion[] };
export function parsePublicTaxonomy(value: Json): PublicTaxonomy {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('catalog_taxonomy_invalid');
  if (!Array.isArray(value['groups']) || !Array.isArray(value['occasions'])) throw new Error('catalog_taxonomy_invalid');
  return value as unknown as PublicTaxonomy;
}
export function publicName(item: { slug: string; names: Partial<Record<Lang, string>> }, lang: Lang) {
  return item.names[lang] || item.names.en || item.slug;
}
