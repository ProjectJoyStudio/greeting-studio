// The signed-in staff member's support rights, operator record and counters.
// One light request: on entering a page, after every support action, and once a
// minute while the tab is visible — never in a hidden tab and never for people who
// are not support staff. With `present` it is also the presence heartbeat of an open
// support page; no connection is kept open for presence.
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { SUP_QUERY_KEY } from "./admin-model";
import { loadSupportDeskFn } from "./admin.functions";

export function useSupportDesk(present: boolean, enabled = true) {
  const load = useServerFn(loadSupportDeskFn);
  return useQuery({
    queryKey: [SUP_QUERY_KEY, "desk", present],
    queryFn: () => load({ data: { present } }),
    enabled,
    staleTime: 15_000,
    retry: false,
    refetchInterval: (query) => (query.state.data?.staff ? 60_000 : false),
    refetchIntervalInBackground: false,
  });
}
