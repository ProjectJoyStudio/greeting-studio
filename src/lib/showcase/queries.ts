import { infiniteQueryOptions } from "@tanstack/react-query";
import { listPublicShowcase } from "./showcase.functions";
import type { WorkCategory } from "./model";

export const publicShowcaseOptions = (category: WorkCategory) => infiniteQueryOptions({
  queryKey: ["public-showcase", category], initialPageParam: 1,
  queryFn: ({ pageParam }) => listPublicShowcase({ data: { category, page: pageParam } }),
  getNextPageParam: (last, pages) => pages.length * 12 < last.count ? pages.length + 1 : undefined,
  staleTime: 0,
});