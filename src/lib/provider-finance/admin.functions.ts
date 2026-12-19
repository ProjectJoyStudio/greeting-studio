// Provider Finance Management server functions (orders 33 and 33.1). Every one checks the caller
// on the server: the Super Admin, or an Admin holding the individual permission. The pages only
// reflect that. Recording a top-up or a balance starts no payment and changes no customer credit;
// a refresh contacts a provider only when the database allows it, and it does not today.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  EXPENSE_PERIODS, FINANCE_PERMISSIONS, NO_FINANCE_RIGHTS, connectionSchema, entrySchema,
  type ExpenseReport, type FinanceData, type FinanceEntryResult, type FinanceGrantRow, type FinanceLedger, type FinanceResult, type FinanceRights,
  type FinanceSaveResult, type FinanceTopUpPage, type SyncOutcome,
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

// ---- Order 33.1: expenses, top-up history, records made by hand, refresh ----
export const loadProviderFinanceExpensesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ period: z.enum(EXPENSE_PERIODS) }).parse(input))
  .handler(async ({ data, context }): Promise<FinanceResult<ExpenseReport>> => {
    try {
      const lib = await api();
      await lib.requireFinance(context.userId, "view");
      return { ok: true, data: await lib.financeExpenses(data.period) };
    } catch (err) {
      return { ok: false, code: forbidden(err) ? "forbidden" : "unavailable" };
    }
  });

export const loadProviderFinanceTopUpsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ accountId: z.string().uuid().nullable(), before: z.string().datetime({ offset: true }).nullable() }).parse(input))
  .handler(async ({ data, context }): Promise<FinanceResult<FinanceTopUpPage>> => {
    try {
      const lib = await api();
      await lib.requireFinance(context.userId, "view");
      return { ok: true, data: await lib.listTopUps(data.accountId, data.before) };
    } catch (err) {
      return { ok: false, code: forbidden(err) ? "forbidden" : "unavailable" };
    }
  });

export const loadProviderFinanceLedgerFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ accountId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<FinanceResult<FinanceLedger>> => {
    try {
      const lib = await api();
      await lib.requireFinance(context.userId, "view");
      return { ok: true, data: await lib.accountLedger(data.accountId) };
    } catch (err) {
      return { ok: false, code: forbidden(err) ? "forbidden" : "unavailable" };
    }
  });

/** A confirmed balance, a top-up, a correction, an expense total or a cancellation. Checked again and audited in the database. */
export const recordProviderFinanceEntryFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => entrySchema.parse(input))
  .handler(async ({ data, context }): Promise<FinanceEntryResult> => {
    try {
      const lib = await api();
      await lib.requireFinance(context.userId, "manage");
      return await lib.recordFinanceEntry(context.userId, data);
    } catch (err) {
      return { ok: false, code: forbidden(err) ? "forbidden" : "failed" };
    }
  });

export const saveProviderFinanceConnectionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => connectionSchema.parse(input))
  .handler(async ({ data, context }): Promise<FinanceSaveResult> => {
    try {
      const lib = await api();
      await lib.requireFinance(context.userId, "manage");
      return await lib.saveFinanceConnection(context.userId, data);
    } catch (err) {
      return { ok: false, code: forbidden(err) ? "forbidden" : "failed" };
    }
  });

/** A manual refresh of one account. Refused by the database while external synchronization is switched off. */
export const refreshProviderFinanceAccountFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ accountId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<SyncOutcome> => {
    try {
      await (await api()).requireFinance(context.userId, "manage");
      const { syncAccount } = await import("./sync.server");
      return await syncAccount(data.accountId, "manual");
    } catch (err) {
      return { ok: false, code: forbidden(err) ? "forbidden" : "failed" };
    }
  });
