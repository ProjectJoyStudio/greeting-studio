import type { PublicCatalogCard } from "@/lib/public-catalog.functions";

/** Loaded pages as one list in server order; a card already shown is never repeated. */
export function mergeCardPages(pages: { cards: PublicCatalogCard[] }[]): PublicCatalogCard[] {
  const seen = new Set<string>();
  const out: PublicCatalogCard[] = [];
  for (const page of pages) {
    for (const card of page.cards) {
      if (seen.has(card.id)) continue;
      seen.add(card.id);
      out.push(card);
    }
  }
  return out;
}
