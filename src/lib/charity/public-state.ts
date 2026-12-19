import { queryOptions, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { supabase } from "@/integrations/supabase/client";

import { loadCharityIllustrationFn, loadPublicCharityReportsFn } from "./admin.functions";
import { parsePublicState, type CharityPublicState } from "./model";

export const CHARITY_STATE_KEY = ["charity-public-state"] as const;
export const MY_DONATIONS_KEY = ["charity-my-donations"] as const;
export const CHARITY_ILLUSTRATION_KEY = ["charity-illustration"] as const;

async function fetchCharityState(): Promise<CharityPublicState> {
  const { data, error } = await supabase.rpc("charity_public_state");
  if (error) throw new Error("unavailable");
  return parsePublicState(data);
}

/** The current collection in credits and the box texts, read from the recorded donations for visitors and customers alike. */
export function useCharityState() {
  return useQuery({ queryKey: CHARITY_STATE_KEY, queryFn: fetchCharityState, staleTime: 60_000 });
}

/**
 * The address of the administrator's replacement illustration, asked only when one is saved.
 * The address is short-lived, so it is asked again well before it expires.
 */
export function useCharityIllustration(version: number | null) {
  const load = useServerFn(loadCharityIllustrationFn);
  return useQuery({
    queryKey: [...CHARITY_ILLUSTRATION_KEY, version],
    queryFn: async () => (await load()).url,
    enabled: version !== null,
    staleTime: 6 * 60 * 60 * 1000,
  });
}

/** One page of the public reports: published reports and lifetime totals in credits. */
export const charityReportsQuery = (page: number) => queryOptions({
  queryKey: ["charity-public-reports", page] as const,
  queryFn: async () => {
    const result = await loadPublicCharityReportsFn({ data: { page } });
    if (!result.ok) throw new Error("unavailable");
    return result.data;
  },
  staleTime: 5 * 60 * 1000,
});
