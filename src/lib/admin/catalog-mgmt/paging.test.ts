import { describe, it, expect } from 'vitest';
import { CATALOG_PAGE_SIZE, catalogSearch, catalogPage } from './paging';
import { readCatalogRows } from './read-rows';
import { variantShallowPatch } from './variant-patch';
describe('Catalog administration page rules', () => {
  it('continues scoped reads when the API returns fewer rows than requested', async () => {
    const stored = ['a','b','c','d','e'];
    const offsets: number[] = [];
    const rows = await readCatalogRows(async (start) => { offsets.push(start); return { data: stored.slice(start, start + 2), error: null }; });
    expect(rows).toEqual(stored);
    expect(offsets).toEqual([0,2,4,5]);
  });
  it('does not silently accept a failed related-record read', async () => {
    await expect(readCatalogRows(async () => ({ data: null, error: new Error('failed') }))).rejects.toThrow('failed');
  });
  it('uses twenty records per page', () => { expect(CATALOG_PAGE_SIZE).toBe(20); });
  it('keeps search and filters on a different page', () => {
    const first = catalogSearch({ q: 'Félicitations', occasion: 'graduation', status: 'published', langFilter: 'incomplete', sort: 'name', flagRec: true, page: 1 });
    expect(catalogSearch({ ...first, page: 3 })).toEqual({ ...first, page: 3 });
  });
  it('refuses invalid page replies instead of treating them as an empty list', () => {
    expect(() => catalogPage({ ids: [], total: 'unknown', page: 1 })).toThrow();
    expect(catalogPage({ ids: ['a'], total: 45, page: 2 })).toEqual({ ids: ['a'], total: 45, page: 2 });
  });
  it('uses the same complete shallow patch for single and bulk changes', () => {
    expect(variantShallowPatch({ displayOrder: 7, publishAt: '2027-01-02T12:00:00Z', internalName: 'name', status: 'hidden', allowSharing: false }, null)).toEqual({ display_order: 7, publication_date: '2027-01-02T12:00:00Z', internal_name: 'name', status: 'hidden', is_hidden: true, is_archived: false, allow_sharing: false });
  });
});
