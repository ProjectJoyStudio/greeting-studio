import { Link } from '@tanstack/react-router';
import { useI18n } from '@/lib/i18n';
import { usePublicTaxonomy } from '@/lib/catalog/usePublicCards';
import { publicName } from '@/lib/catalog/public-groups';
import { groupText } from '@/lib/catalog/group-i18n';
import { slugToParam } from '@/lib/catalog/categories';
export function PublicCategoryButtons({ selected }: { selected: string }) {
  const { t, lang } = useI18n();
  const taxonomy = usePublicTaxonomy();
  const groups = [{ slug: 'all', label: t('catalog_all') }, ...(taxonomy.data?.groups ?? []).map((g) => ({ slug: g.slug, label: publicName(g, lang) }))];
  if (taxonomy.isError) return <p role="alert" className="text-sm text-muted-foreground">{groupText("loadError", lang)}</p>;
  return <div className="flex flex-wrap gap-2">{groups.map((g) => <Link key={g.slug} to="/catalog/$category" params={{ category: slugToParam(g.slug) }} aria-current={selected === g.slug ? 'page' : undefined} className={selected === g.slug ? 'rounded-full bg-primary px-4 py-1.5 text-xs font-medium text-primary-foreground' : 'rounded-full border border-border bg-card/70 px-4 py-1.5 text-xs font-medium text-foreground/80 transition hover:border-primary/40'}>{g.label}</Link>)}</div>;
}
