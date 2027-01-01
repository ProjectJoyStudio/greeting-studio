import { useI18n } from '@/lib/i18n';
import { useCatalogMgmt } from '@/lib/admin/catalog-mgmt/store';
import { useCatalogListState } from '@/lib/admin/catalog-mgmt/list-state';
import { catalogListText } from '@/lib/admin/catalog-mgmt/list-i18n';
import { CATALOG_PAGE_SIZE } from '@/lib/admin/catalog-mgmt/paging';
export function ListPagination({ variants = false }: { variants?: boolean }) {
  const { total, page, loading } = useCatalogMgmt();
  const { lang } = useI18n();
  const { filters, setFilter, setPage } = useCatalogListState();
  const count = Math.max(1, Math.ceil(total / CATALOG_PAGE_SIZE));
  const L = (key: Parameters<typeof catalogListText>[0]) => catalogListText(key, lang);
  return <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/60 bg-card/70 p-3 text-sm">
    <span aria-live="polite">{loading ? L('loading') : `${L('total')}: ${total} · ${L('page')} ${page} / ${count}`}</span>
    <label className="flex items-center gap-2">{L('sort')}<select value={filters.sort ?? 'newest'} onChange={(e) => setFilter('sort', e.target.value)} className="rounded border border-border bg-background px-2 py-1">{(['newest','oldest','name',...(variants ? ['order' as const] : [])] as const).map((sort) => <option key={sort} value={sort}>{L(sort)}</option>)}</select></label>
    <div className="flex gap-2"><button type="button" disabled={loading || page <= 1} onClick={() => setPage(page - 1)} className="rounded border border-border bg-background px-3 py-1 disabled:opacity-40">{L('previous')}</button><button type="button" disabled={loading || page >= count} onClick={() => setPage(page + 1)} className="rounded border border-border bg-background px-3 py-1 disabled:opacity-40">{L('next')}</button></div>
  </div>;
}
