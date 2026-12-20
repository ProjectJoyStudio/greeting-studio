// Project Joy Accounting, Income server functions (Order 35.1). Each one reads the caller's rights fresh
// from the database: the Super Admin always passes, anyone else only with the individual permission.
// Viewing never includes creating or correcting; single records need their own permission.
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  incomeCorrectionSchema, incomeEntrySchema, incomeQuerySchema, incomeRecordsSchema,
  type IncomeData, type IncomeRecordsPage, type TotalsStep,
} from "./income";
import type { AccountingRead, AccountingSave } from "./model";

const rightsApi = () => import("./accounting.server");
const api = () => import("./income.server");
const forbidden = (err: unknown) => err instanceof Error && err.message === "forbidden";
const readFailure = (err: unknown) => ({ ok: false as const, code: forbidden(err) ? ("forbidden" as const) : ("unavailable" as const) });
const saveFailure = (err: unknown) => ({ ok: false as const, code: forbidden(err) ? "forbidden" : "failed" });

export const loadIncomeFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => incomeQuerySchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingRead<IncomeData>> => {
    try {
      const rights = await (await rightsApi()).requireAccounting(context.userId, "view_income");
      return { ok: true, data: await (await api()).incomeData(context.userId, rights, data) };
    } catch (err) { return readFailure(err); }
  });

export const loadIncomeRecordsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => incomeRecordsSchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingRead<IncomeRecordsPage>> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "view_income_details");
      return { ok: true, data: await (await api()).incomeRecords(context.userId, data) };
    } catch (err) { return readFailure(err); }
  });

export const addIncomeFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => incomeEntrySchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingSave> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "edit_records");
      return await (await api()).addIncome(context.userId, data);
    } catch (err) { return saveFailure(err); }
  });

export const correctIncomeFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => incomeCorrectionSchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingSave> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "correct_records");
      return await (await api()).correctIncome(context.userId, data);
    } catch (err) { return saveFailure(err); }
  });

export const prepareIncomeTotalsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<TotalsStep> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "manage_settings");
      return await (await api()).prepareTotals(context.userId);
    } catch (err) { return saveFailure(err); }
  });
