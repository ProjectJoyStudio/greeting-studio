// Provider Finance Management server functions (orders 33 and 33.1). Every one checks the caller
// on the server: the Super Admin, or an Admin holding the individual permission. The pages only
// reflect that. Recording a top-up or a balance starts no payment and changes no customer credit;
// a refresh makes read-only requests to a provider only when the database allows it.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  EXPENSE_PERIODS, FINANCE_PERMISSIONS, NO_FINANCE_RIGHTS, connectionSchema, entrySchema, syncSetSchema,
  type ExpenseReport, type FinanceBell, type FinanceData, type FinanceWarnings, type FinanceEntryResult, type FinanceGrantRow, type FinanceLedger, type FinanceResult, type FinanceRights,
  type FinanceSaveResult, type FinanceTopUpPage, type SyncOutcome,
} from "./model";

const api = () => import("./admin.server");
/** Brings the warnings up to date after a change. Never throws and never blocks the change itself. */
const reevaluate = async () => (await import("./warnings.server")).evaluateWarnings();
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
      const saved = await lib.saveFinanceAccount(context.userId, data.id, data.part, data.value, data.expectedVersion);
      if (saved.ok) await reevaluate();
      return saved;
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
      const recorded = await lib.recordFinanceEntry(context.userId, data);
      if (recorded.ok) await reevaluate();
      return recorded;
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
      const saved = await lib.saveFinanceConnection(context.userId, data);
      if (saved.ok) await reevaluate();
      return saved;
    } catch (err) {
      return { ok: false, code: forbidden(err) ? "forbidden" : "failed" };
    }
  });

/** A manual read-only refresh of one account. The database refuses it when updates are switched off for the account. */
export const refreshProviderFinanceAccountFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ accountId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<SyncOutcome> => {
    try {
      await (await api()).requireFinance(context.userId, "manage");
      const { syncAccount } = await import("./sync.server");
      const outcome = await syncAccount(data.accountId, "manual");
      // A success and a recorded failure both change what the warnings must show.
      if (outcome.ok || outcome.code === "failed") await reevaluate();
      return outcome;
    } catch (err) {
      return { ok: false, code: forbidden(err) ? "forbidden" : "failed" };
    }
  });

// ---- Order 33.2: per-account updates switch, financial warnings, header indicator ----
export const setProviderFinanceSyncFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => syncSetSchema.parse(input))
  .handler(async ({ data, context }): Promise<FinanceSaveResult> => {
    try {
      const lib = await api();
      await lib.requireFinance(context.userId, "manage");
      const saved = await lib.saveFinanceSync(context.userId, data.id, data.enabled, data.expectedVersion);
      if (saved.ok) await reevaluate();
      return saved;
    } catch (err) {
      return { ok: false, code: forbidden(err) ? "forbidden" : "failed" };
    }
  });

/** Open and resolved warnings with their history. Evaluated from the recorded data first; no provider is contacted. */
export const loadProviderFinanceWarningsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<FinanceResult<FinanceWarnings>> => {
    try {
      await (await api()).requireFinance(context.userId, "view");
      const lib = await import("./warnings.server");
      await lib.evaluateWarnings();
      return { ok: true, data: await lib.listWarnings() };
    } catch (err) {
      return { ok: false, code: forbidden(err) ? "forbidden" : "unavailable" };
    }
  });

/** Counts for the admin header indicator. Answered only to administrators who may view provider finance. */
export const loadProviderFinanceBellFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<FinanceResult<FinanceBell>> => {
    try {
      await (await api()).requireFinance(context.userId, "view");
      return { ok: true, data: await (await import("./warnings.server")).bellState() };
    } catch (err) {
      return { ok: false, code: forbidden(err) ? "forbidden" : "unavailable" };
    }
  });
