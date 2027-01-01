import type { PublicCatalogCard as CardRow } from "@/lib/public-catalog.functions";
import { normalizeCategorySlug } from "./categories";
import type { PublicTaxonomy } from "./public-groups";

/** All stable category keys a card belongs to (occasions + facet ids/slugs). */
export function cardCategoryKeys(card: CardRow): string[] {
  const slugs = [card.primary_occasion, ...card.additional.map((a) => a.occasion)]
    .filter((occasion) => occasion && occasion.is_active !== false)
    .map((occasion) => normalizeCategorySlug(occasion!.slug));
  const facets = (card.facets ?? []).map((f) => normalizeCategorySlug(f));
  return [...slugs, ...facets];
}

/** Deduplicated, category- and search-filtered card list. */
export function filterCards(
  cards: CardRow[],
  opts: { category?: string; query?: string; lang: string; taxonomy?: PublicTaxonomy },
): CardRow[] {
  const q = (opts.query ?? "").trim().toLowerCase();
  const seen = new Set<string>();
  return cards.filter((c) => {
    if (seen.has(c.id)) return false;
    if (opts.category && opts.category !== "all") {
      const group = opts.taxonomy?.groups.find((g) => g.slug === opts.category);
      const occasionKeys = [c.primary_occasion, ...c.additional.map((a) => a.occasion)]
        .filter((o) => o && o.is_active !== false)
        .map((o) => normalizeCategorySlug(o!.slug));
      if (group ? !group.members.some((m) => occasionKeys.includes(normalizeCategorySlug(m)))
        : !cardCategoryKeys(c).includes(opts.category)) return false;
    }
    if (q) {
      const tr = c.translations.find((x) => x.language_code === opts.lang) ?? c.translations[0];
      const keys = cardCategoryKeys(c);
      const occasionNames = (opts.taxonomy?.occasions ?? [])
        .filter((o) => keys.includes(normalizeCategorySlug(o.slug)))
        .map((o) => o.names[opts.lang as keyof typeof o.names] || o.names.en || o.slug);
      const hay = [c.internal_name, tr?.title, tr?.greeting_text, ...occasionNames].filter(Boolean).join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    seen.add(c.id);
    return true;
  });
}