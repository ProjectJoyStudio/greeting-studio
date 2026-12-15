// Greeting Calendar access (order 18): the signed-in customer's own access and,
// for Admin and Super Admin, the "Access and Renewal" page. The customer id always
// comes from the session, never from the request.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  ACCESS_FILTERS, ACCESS_VIEWS, TERMS_MONTHS_MAX, TERMS_PRICE_MAX,
  type AccessCustomerRow, type AccessFailureRow, type AccessStats, type AccessTransactionRow, type CalendarAccessLoad, type CalendarAccessResult,
} from "./access-model";
import type { CalPage, CalResult } from "./admin-model";

const api = () => import("./access.server");
const price = z.number().int().min(0).max(TERMS_PRICE_MAX);
const months = z.number().int().min(1).max(TERMS_MONTHS_MAX);

export const loadCalendarAccessFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<CalendarAccessLoad> => {
    try {
      return { ok: true, access: await (await api()).loadCalendarAccess(context.userId) };
    } catch {
      return { ok: false };
    }
  });

/** Activation or renewal on the terms the customer was shown; the same key never charges twice. */
export const activateCalendarAccessFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ price, months, key: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<CalendarAccessResult> => {
    try {
      return await (await api()).activateCalendarAccess(context.userId, data.price, data.months, data.key);
    } catch {
      return { ok: false, code: "failed", access: null };
    }
  });

/** Turning automatic renewal on needs the customer's explicit consent to the shown terms. */
export const setCalendarAutoRenewFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.discriminatedUnion("enabled", [
    z.object({ enabled: z.literal(true), consent: z.literal(true), price, months }),
    z.object({ enabled: z.literal(false) }),
  ]).parse(input))
  .handler(async ({ data, context }): Promise<CalendarAccessResult> => {
    try {
      const lib = await api();
      return data.enabled
        ? await lib.setCalendarAutoRenew(context.userId, true, data.price, data.months)
        : await lib.setCalendarAutoRenew(context.userId, false, null, null);
    } catch {
      return { ok: false, code: "failed", access: null };
    }
  });

// ---- Administration ----
export type AccessAdminData = {
  stats: AccessStats;
  customers: CalPage<AccessCustomerRow> | null;
  transactions: CalPage<AccessTransactionRow> | null;
  failures: CalPage<AccessFailureRow> | null;
};

export const loadCalendarAccessAdminFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    view: z.enum(ACCESS_VIEWS), filter: z.enum(ACCESS_FILTERS).nullable(), page: z.number().int().min(1).max(100000),
  }).parse(input))
  .handler(async ({ data, context }): Promise<CalResult<AccessAdminData>> => {
    try {
      const lib = await api();
      await lib.requireAccessAdmin(context.userId);
      const [stats, customers, transactions, failures] = await Promise.all([
        lib.accessStats(),
        data.view === "customers" ? lib.listAccessCustomers(data.filter, data.page) : null,
        data.view === "transactions" ? lib.listAccessTransactions(data.page) : null,
        data.view === "failed" ? lib.listAccessFailures(data.page) : null,
      ]);
      return { ok: true, data: { stats, customers, transactions, failures } };
    } catch (err) {
      return { ok: false, code: err instanceof Error && err.message === "forbidden" ? "forbidden" : "unavailable" };
    }
  });

/** New price and duration. Runs as the administrator; the database checks the role and writes the audit record. */
export const saveCalendarAccessTermsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ price, months }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: boolean; code?: "forbidden" | "failed" }> => {
    const { error } = await context.supabase.rpc("greeting_calendar_access_save_terms", { _price: data.price, _months: data.months });
    if (!error) return { ok: true };
    return { ok: false, code: error.code === "42501" ? "forbidden" : "failed" };
  });
