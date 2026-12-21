// Project Joy Accounting, Expenses server functions (Order 35.2). Each one reads the caller's rights
// fresh from the database: the Super Admin always passes, anyone else only with the individual
// permission. Viewing never includes entering, correcting or confirming a reconciliation.
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  consolidateSchema, deadlineSchema, statementRequirementSchema, expenseCorrectionSchema, expenseEntrySchema, expensePaymentSchema, expenseRecordsSchema, expensesQuerySchema,
  providerClassSchema, reconciliationQuerySchema, statementSchema, topupsQuerySchema,
  type ConsolidateResult, type ExpenseRecordsPage, type ExpensesData, type Reconciliation, type TopupsPage,
} from "./expenses";
import { hasAccounting, type AccountingRead, type AccountingSave } from "./model";

const rightsApi = () => import("./accounting.server");
const api = () => import("./expenses.server");
const forbidden = (err: unknown) => err instanceof Error && err.message === "forbidden";
const readFailure = (err: unknown) => ({ ok: false as const, code: forbidden(err) ? ("forbidden" as const) : ("unavailable" as const) });
const saveFailure = (err: unknown) => ({ ok: false as const, code: forbidden(err) ? "forbidden" : "failed" });

export const loadExpensesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => expensesQuerySchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingRead<ExpensesData>> => {
    try {
      const rights = await (await rightsApi()).requireAccounting(context.userId, "view_expenses");
      return { ok: true, data: await (await api()).expensesData(context.userId, rights, data) };
    } catch (err) { return readFailure(err); }
  });

export const loadReconciliationFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => reconciliationQuerySchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingRead<Reconciliation>> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "view_expenses");
      return { ok: true, data: await (await api()).reconciliation(context.userId, data.accountId, data.month) };
    } catch (err) { return readFailure(err); }
  });

export const loadExpenseRecordsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => expenseRecordsSchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingRead<ExpenseRecordsPage>> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "view_expense_details");
      return { ok: true, data: await (await api()).expenseRecords(context.userId, data) };
    } catch (err) { return readFailure(err); }
  });

export const loadProviderTopupsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => topupsQuerySchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingRead<TopupsPage>> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "view_expense_details");
      return { ok: true, data: await (await api()).providerTopups(context.userId, data) };
    } catch (err) { return readFailure(err); }
  });

export const consolidateProviderMonthsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => consolidateSchema.parse(input))
  .handler(async ({ data, context }): Promise<ConsolidateResult> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "confirm_reconciliations");
      return await (await api()).consolidateMonths(context.userId, data.months);
    } catch (err) { return saveFailure(err); }
  });

export const addExpenseFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => expenseEntrySchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingSave> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "edit_records");
      return await (await api()).addExpense(context.userId, data);
    } catch (err) { return saveFailure(err); }
  });

export const payExpenseFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => expensePaymentSchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingSave> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "edit_records");
      return await (await api()).payExpense(context.userId, data);
    } catch (err) { return saveFailure(err); }
  });

export const correctExpenseFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => expenseCorrectionSchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingSave> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "correct_records");
      return await (await api()).correctExpense(context.userId, data);
    } catch (err) { return saveFailure(err); }
  });

export const confirmStatementFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => statementSchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingSave> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "confirm_reconciliations");
      return await (await api()).confirmStatement(context.userId, data);
    } catch (err) { return saveFailure(err); }
  });

/** The accounting class of a provider account: a settings change, so it needs the right to manage accounting settings. */
export const classifyProviderFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => providerClassSchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingSave> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "manage_settings");
      return await (await api()).classifyProvider(context.userId, data);
    } catch (err) { return saveFailure(err); }
  });

/** The payment deadline of an expense or statement. The database checks the right for that kind of record again. */
export const setDeadlineFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => deadlineSchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingSave> => {
    try {
      const rights = await (await rightsApi()).requireAccounting(context.userId, "any");
      if (!hasAccounting(rights, "edit_records") && !hasAccounting(rights, "confirm_reconciliations")) return { ok: false, code: "forbidden" };
      return await (await api()).setDeadline(context.userId, data);
    } catch (err) { return saveFailure(err); }
  });

/** Whether a statement is expected for a provider account: a settings change. */
export const setStatementRequirementFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => statementRequirementSchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingSave> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "manage_settings");
      return await (await api()).setStatementRequirement(context.userId, data);
    } catch (err) { return saveFailure(err); }
  });
