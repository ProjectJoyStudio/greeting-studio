import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { CUSTOMER_STATUS_FILTERS, type CustomerDetailsData, type CustomersData } from "./customers";

// Customer e-mails and balances: Admin and Super Admin only (is_full_admin), never the Editor role.
export const loadCustomersFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ search: z.string().trim().max(254), status: z.enum(CUSTOMER_STATUS_FILTERS), page: z.number().int().min(1).max(1_000_000) }))
  .handler(async ({ context, data }): Promise<CustomersData> => {
    setResponseHeader("Cache-Control", "private, no-store");
    const { data: allowed, error } = await context.supabase.rpc("is_full_admin", { _user_id: context.userId });
    if (error || allowed !== true) return { allowed: false, unavailable: false, total: 0, page: 1, rows: [] };
    const { readCustomers } = await import("./customers.server");
    return readCustomers(data.search, data.status, data.page);
  });

export const loadCustomerDetailsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ userId: z.string().uuid() }))
  .handler(async ({ context, data }): Promise<CustomerDetailsData> => {
    setResponseHeader("Cache-Control", "private, no-store");
    const { data: allowed, error } = await context.supabase.rpc("is_full_admin", { _user_id: context.userId });
    if (error || allowed !== true) return { allowed: false, unavailable: false, customer: null };
    const { readCustomerDetails } = await import("./customers.server");
    return readCustomerDetails(data.userId);
  });
