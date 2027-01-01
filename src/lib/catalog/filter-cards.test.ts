import { describe, it, expect } from 'vitest';
import { filterCards } from './filter-cards';
import type { PublicCatalogCard } from '@/lib/public-catalog.functions';
import type { PublicTaxonomy } from './public-groups';
function card(id: string, primary: string, additional: string[] = [], facets: string[] = []): PublicCatalogCard {
  return { id, internal_name: id, status: 'published', is_hidden: false, is_archived: false, deleted_at: null, background: null, primary_occasion: { slug: primary, is_active: true }, additional: additional.map((slug) => ({ occasion: { slug, is_active: true } })), facets, translations: [], text_designs: [] };
}
const taxonomy: PublicTaxonomy = { groups: [{ id: 'wedding', slug: 'wedding_anniversary', active: true, order: 2, names: {}, members: ['wedding','engagement','anniversary'] }], occasions: [{ id: 'engagement', slug: 'engagement', active: true, visible: true, names: { en: 'Engagement', ru: 'Помолвка', uk: 'Заручини', pl: 'Zaręczyny', de: 'Verlobung', fr: 'Fiançailles' } }] };
describe('Public grouped catalog filtering', () => {
  it('includes wedding, engagement and anniversary cards, including additional occasions, without unrelated cards', () => {
    const cards = [card('w','wedding'),card('e','engagement'),card('a','anniversary'),card('extra','birthday',['wedding']),card('other','birthday')];
    expect(filterCards(cards, { category: 'wedding_anniversary', lang: 'en', taxonomy }).map((c) => c.id)).toEqual(['w','e','a','extra']);
  });
  it('does not classify a card by a similarly named visual theme', () => {
    expect(filterCards([card('theme','birthday',[],['wedding'])], { category: 'wedding_anniversary', lang: 'en', taxonomy })).toEqual([]);
  });
  it('preserves search by individual localized occasion in all six languages', () => {
    for (const [lang,query] of Object.entries(taxonomy.occasions[0]!.names)) {
      expect(filterCards([card('e','engagement'),card('other','birthday')], { query, lang, taxonomy }).map((c) => c.id)).toEqual(['e']);
    }
  });
  it('keeps individual occasion links and deduplicates All', () => {
    const e = card('e','engagement');
    expect(filterCards([e,card('other','birthday')], { category: 'engagement', lang: 'en', taxonomy }).map((c) => c.id)).toEqual(['e']);
    expect(filterCards([e,e,card('other','birthday')], { category: 'all', lang: 'en', taxonomy }).map((c) => c.id)).toEqual(['e','other']);
  });
  it('does not use an inactive occasion for a grouped match', () => {
    const e = card('e','engagement');
    e.primary_occasion!.is_active = false;
    expect(filterCards([e], { category: 'wedding_anniversary', lang: 'en', taxonomy })).toEqual([]);
  });
});
