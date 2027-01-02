import { Link } from '@tanstack/react-router';
import { Sparkles } from 'lucide-react';
import { editorText } from '@/lib/card-editor/i18n';
import { useI18n } from '@/lib/i18n';
import { usePublicTaxonomy } from '@/lib/catalog/usePublicCards';
import { publicName } from '@/lib/catalog/public-groups';
import { groupText } from '@/lib/catalog/group-i18n';
import { slugToParam } from '@/lib/catalog/categories';
export const CREATE_YOUR_OWN = 'create-your-own';
export function PublicCategoryButtons({ selected }: { selected: string }) {
  const { t, lang } = useI18n();
  const taxonomy = usePublicTaxonomy();
  const groups = (taxonomy.data?.groups ?? []).map((g) => ({ slug: g.slug, label: publicName(g, lang) }));
  const chip = (on: boolean) => on ? 'rounded-full border border-primary bg-primary px-4 py-1.5 text-xs font-medium text-primary-foreground shadow-sm' : 'rounded-full border border-border bg-card px-4 py-1.5 text-xs font-medium text-card-foreground transition hover:border-primary/40';
  const own = selected === CREATE_YOUR_OWN;
  if (taxonomy.isError) return <p role="alert" className="text-sm text-muted-foreground">{groupText("loadError", lang)}</p>;
  return <div className="relative z-40 flex flex-wrap gap-2">
    <Link to="/catalog/$category" params={{ category: 'all' }} aria-current={selected === 'all' ? 'page' : undefined} className={chip(selected === 'all')}>{t('catalog_all')}</Link>
    <Link to="/catalog/create-your-own" aria-current={own ? 'page' : undefined} className={`catalog-create-own inline-flex items-center gap-1.5 rounded-full border border-gold/70 px-4 py-1.5 text-xs font-semibold shadow-warm transition hover:opacity-95 ${own ? 'outline outline-2 outline-offset-2 outline-gold' : ''}`}><Sparkles className="h-3.5 w-3.5" aria-hidden />{editorText('category', lang)}</Link>
    {groups.map((g) => <Link key={g.slug} to="/catalog/$category" params={{ category: slugToParam(g.slug) }} aria-current={selected === g.slug ? 'page' : undefined} className={chip(selected === g.slug)}>{g.label}</Link>)}
  </div>;
}
