import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { useAdminRole } from "./role";
import { loadMyStaffAccess } from "./sections.functions";
import { NO_STAFF_ACCESS } from "./sections";

/**
 * The signed-in staff member's section access, kept per account and re-read
 * regularly and on returning to the tab, so a change by the Super Admin shows
 * without signing out. The server still decides on every request.
 */
export function useStaffAccess() {
  const { role, email } = useAdminRole();
  const load = useServerFn(loadMyStaffAccess);
  const enabled = role === "editor" || role === "admin" || role === "super_admin";
  const query = useQuery({
    queryKey: ["staff-access", email ?? "", role ?? ""],
    queryFn: () => load(),
    enabled,
    staleTime: 15_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    retry: 1,
  });
  return { access: enabled ? (query.data ?? NO_STAFF_ACCESS) : NO_STAFF_ACCESS, ready: !enabled || query.isSuccess || query.isError };
}
