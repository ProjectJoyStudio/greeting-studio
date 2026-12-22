import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { UNAVAILABLE_ADMIN_OVERVIEW, type AdminOverviewData } from "./overview";

/** The compact Overview holds customer-order and financial totals: Editors never receive them by role alone. */
export const loadAdminOverviewFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AdminOverviewData> => {
    const { data: allowed, error } = await context.supabase.rpc("is_full_admin", { _user_id: context.userId });
    if (error || allowed !== true) return UNAVAILABLE_ADMIN_OVERVIEW;
    const { readAdminOverview } = await import("./overview.server");
    return readAdminOverview(context.userId);
  });
