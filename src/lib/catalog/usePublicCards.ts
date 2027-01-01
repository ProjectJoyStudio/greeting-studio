import { useQuery } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import { getPublicCatalogCards, type PublicCatalogCard } from "@/lib/public-catalog.functions";
import { parsePublicTaxonomy } from "./public-groups";

export type CardRow = PublicCatalogCard;

/** Published official Project Joy catalog cards (customer cards never included). */
export function usePublicCards() {
  return useQuery({
    queryKey: ["public-catalog-cards"],
    queryFn: async (): Promise<CardRow[]> => getPublicCatalogCards(),
  });
}

/** Catalog-only groups and localized occasions; Events taxonomy stays unchanged. */
export function usePublicTaxonomy() {
  return useQuery({
    queryKey: ["public-catalog-taxonomy"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("catalog_public_taxonomy", { _admin: false });
      if (error) throw error;
      return parsePublicTaxonomy(data);
    },
  });
}

export { cardCategoryKeys, filterCards } from "./filter-cards";
