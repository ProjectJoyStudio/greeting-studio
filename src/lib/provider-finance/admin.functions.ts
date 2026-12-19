// Provider Finance Management server functions (order 33, stage 1). Every one checks the caller on
// the server: the Super Admin, or an Admin holding the individual permission. The pages only
// reflect that. Nothing here contacts a provider, tops anything up or changes a balance.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  FINANCE_PERMISSIONS, NO_FINANCE_RIGHTS,
  type FinanceData, type FinanceGrantRow, type FinanceResult, type FinanceRights, type FinanceSaveResult,
} from "./model";

const api = () => import("./admin.server");
const forbidden = (err: unknown) => err instanceof Error && err.message === "forbidden";

/** The caller's own rights, for showing or hiding the admin entry and the controls. */
export const loadMyProviderFinanceRights = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<FinanceRights> => {
    try { return await (await api()).financeRights(context.userId); } catch { return NO_FINANCE_RIGHTS; }
  });

export const loadProviderFinanceFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<FinanceResult<FinanceData>> => {
    try {
      const lib = await api();
      await lib.requireFinance(context.userId, "view");
      return { ok: true, data: await lib.financeData() };
    } catch (err) {
      return { ok: false, code: forbidden(err) ? "forbidden" : "unavailable" };
    }
  });

/** Creates an account (id null) or saves one part of it. Shapes are checked again in admin.server.ts and in the database. */
export const saveProviderFinanceAccountFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    id: z.string().uuid().nullable(), part: z.enum(["identity", "settings"]),
    value: z.record(z.string(), z.unknown()), expectedVersion: z.number().int().min(0).max(1_000_000),
  }).parse(input))
  .handler(async ({ data, context }): Promise<FinanceSaveResult> => {
    try {
      const lib = await api();
      await lib.requireFinance(context.userId, "manage");
      return await lib.saveFinanceAccount(context.userId, data.id, data.part, data.value, data.expectedVersion);
    } catch (err) {
      return { ok: false, code: forbidden(err) ? "forbidden" : "failed" };
    }
  });

/** Individual permissions: Super Admin only. */
export const loadProviderFinanceGrantsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: true; rows: FinanceGrantRow[] } | { ok: false }> => {
    try {
      const lib = await api();
      await lib.requireFinance(context.userId, "superAdmin");
      return { ok: true, rows: await lib.listFinanceGrants() };
    } catch {
      return { ok: false };
    }
  });

export const setProviderFinanceGrantFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ userId: z.string().uuid(), permission: z.enum(FINANCE_PERMISSIONS), grant: z.boolean() }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: boolean }> => {
    try {
      const lib = await api();
      await lib.requireFinance(context.userId, "superAdmin");
      await lib.setFinanceGrant(context.userId, data.userId, data.permission, data.grant);
      return { ok: true };
    } catch {
      return { ok: false };
    }
  });
