import { useQuery } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";

import { parsePublicState, type CharityPublicState } from "./model";

export const CHARITY_STATE_KEY = ["charity-public-state"] as const;
export const MY_DONATIONS_KEY = ["charity-my-donations"] as const;

async function fetchCharityState(): Promise<CharityPublicState> {
  const { data, error } = await supabase.rpc("charity_public_state");
  if (error) throw new Error("unavailable");
  return parsePublicState(data);
}

/** The public counter and box texts, read from the recorded donations for visitors and customers alike. */
export function useCharityState() {
  return useQuery({ queryKey: CHARITY_STATE_KEY, queryFn: fetchCharityState, staleTime: 60_000 });
}
