import { useNavigate, useRouterState } from '@tanstack/react-router';
import { catalogSearch, type CatalogSearch } from './paging';
export function useCatalogListState() {
  const location = useRouterState({ select: (s) => s.location });
  const filters = catalogSearch(location.search as Record<string, unknown>);
  const navigate = useNavigate({ from: '/admin/catalog' });
  const to = location.pathname === '/admin/catalog/backgrounds' ? '/admin/catalog/backgrounds'
    : location.pathname === '/admin/catalog/published' ? '/admin/catalog/published'
    : location.pathname === '/admin/catalog/drafts' ? '/admin/catalog/drafts'
    : location.pathname === '/admin/catalog/hidden' ? '/admin/catalog/hidden'
    : location.pathname === '/admin/catalog/translations' ? '/admin/catalog/translations'
    : '/admin/catalog/variants';
  function setFilter<K extends keyof CatalogSearch>(key: K, value: CatalogSearch[K]) {
    void navigate({ to, search: (previous) => ({ ...previous, [key]: value, page: 1 }), replace: true });
  }
  function setPage(page: number) { void navigate({ to, search: (previous) => ({ ...previous, page }) }); }
  return { filters, setFilter, setPage };
}
