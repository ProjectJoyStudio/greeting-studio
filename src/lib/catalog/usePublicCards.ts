import { useEffect, useMemo, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { supabase } from "@/integrations/supabase/client";
import {
  getPublicCatalogPage,
  type PublicCatalogCard,
  type PublicCatalogCursor,
} from "@/lib/public-catalog.functions";
import { mergeCardPages } from "./card-pages";
import { parsePublicTaxonomy } from "./public-groups";

export type CardRow = PublicCatalogCard;

/** Search text settles before a request is made, so typing does not send one per key. */
function useSettled(value: string, ms = 300) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return settled;
}

/**
 * Published official Project Joy catalog cards, one server page at a time.
 * Category and search are applied by the server to the whole published
 * catalog; each category/search combination keeps its own pages, so an answer
 * for an earlier selection is never shown for the current one.
 */
export function usePublicCardPages(opts: { category?: string | undefined; query: string; lang: string }) {
  const fetchPage = useServerFn(getPublicCatalogPage);
  const query = useSettled(opts.query.trim());
  const category = opts.category && opts.category !== "all" ? opts.category : "";
  // The language only affects which cards match a search.
  const lang = query ? opts.lang : "";

  const result = useInfiniteQuery({
    queryKey: ["public-catalog-cards", category, query, lang],
    initialPageParam: null as PublicCatalogCursor | null,
    queryFn: ({ pageParam, signal }) =>
      fetchPage({ data: { category, query, lang: lang || "en", after: pageParam }, signal }),
    getNextPageParam: (last) => last.next,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });

  const cards = useMemo(() => mergeCardPages(result.data?.pages ?? []), [result.data]);
  const { fetchNextPage, hasNextPage, isFetching } = result;
  const loadMore = useMemo(
    () => () => {
      // One request at a time; a running request is never restarted.
      if (hasNextPage && !isFetching) void fetchNextPage({ cancelRefetch: false });
    },
    [fetchNextPage, hasNextPage, isFetching],
  );

  return {
    cards,
    /** First page of the current selection is still on its way (also while the search text settles). */
    loading: result.isPending || query !== opts.query.trim(),
    error: result.isError && cards.length === 0,
    hasMore: Boolean(hasNextPage),
    loadingMore: result.isFetchingNextPage,
    moreError: result.isFetchNextPageError,
    loadMore,
    retry: () => void result.refetch(),
  };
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
