// Project Joy Accounting, Financial Overview and reports: server functions (Order 35.5). Each one reads the
// caller's rights fresh from the database: the Super Admin always passes, anyone else only with the
// individual permission. Viewing never includes exporting, and an export never includes single records
// the person may not see.
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { hasAccounting, type AccountingPermission, type AccountingRead, type AccountingSave } from "./model";
import {
  EXPORT_PAGE, REPORT_DETAILS, conversionSchema, creditConsolidateSchema, exportDetailsSchema, exportStartSchema, financialsQuerySchema,
  reportOpen, type ConversionData, type DetailKind, type FinancialsData,
} from "./overview";
import type { ExportDetailsPage } from "./overview.server";
import { z } from "zod";

const rightsApi = () => import("./accounting.server");
const api = () => import("./overview.server");
const forbidden = (err: unknown) => err instanceof Error && err.message === "forbidden";
const readFailure = (err: unknown) => ({ ok: false as const, code: forbidden(err) ? ("forbidden" as const) : ("unavailable" as const) });
const saveFailure = (err: unknown) => ({ ok: false as const, code: forbidden(err) ? "forbidden" : "failed" });
const DETAIL_RIGHT: Record<DetailKind, AccountingPermission> = {
  income: "view_income_details", expenses: "view_expense_details", topups: "view_expense_details", charity: "view_charity_details",
};

/** The overview needs its own right; a report needs any accounting right and shows only the parts the person may see. */
export const loadFinancialsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => financialsQuerySchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingRead<FinancialsData>> => {
    try {
      const rights = await (await rightsApi()).requireAccounting(context.userId, data.purpose === "overview" ? "view_overview" : "any");
      return { ok: true, data: await (await api()).financialsData(context.userId, rights, data) };
    } catch (err) { return readFailure(err); }
  });

export const consolidateCreditsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => creditConsolidateSchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingSave> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "view_overview");
      return await (await api()).consolidateCredits(context.userId, data.months);
    } catch (err) { return saveFailure(err); }
  });

/**
 * Starts an export: the export right, a part of the report the person may see, and — when single records
 * are asked for — the right for every kind of record the report would carry. The export is written to the
 * action history before anything is handed over.
 */
export const startReportExportFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => exportStartSchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingSave> => {
    try {
      const rights = await (await rightsApi()).requireAccounting(context.userId, "export_reports");
      const server = await api();
      if (!reportOpen(server.scopeOf(rights), data.kind)) return { ok: false, code: "forbidden" };
      if (data.details && !(REPORT_DETAILS[data.kind] ?? []).some((d) => hasAccounting(rights, DETAIL_RIGHT[d]))) return { ok: false, code: "forbidden" };
      return await server.logExport(context.userId, data);
    } catch (err) { return saveFailure(err); }
  });

export const loadExportDetailsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => exportDetailsSchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingRead<ExportDetailsPage>> => {
    try {
      const rights = await (await rightsApi()).requireAccounting(context.userId, "export_reports");
      if (!hasAccounting(rights, DETAIL_RIGHT[data.detail])) return { ok: false, code: "forbidden" };
      return { ok: true, data: await (await api()).exportDetails(context.userId, data, EXPORT_PAGE) };
    } catch (err) { return readFailure(err); }
  });

export const loadConversionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ recordId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<AccountingRead<ConversionData>> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "any");
      return { ok: true, data: await (await api()).conversionData(context.userId, data.recordId) };
    } catch (err) { return readFailure(err); }
  });

/** Entering needs the right to create records; replacing or cancelling needs the right to correct them (checked in the database). */
export const setConversionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => conversionSchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingSave> => {
    try {
      const rights = await (await rightsApi()).requireAccounting(context.userId, "any");
      if (!hasAccounting(rights, "edit_records") && !hasAccounting(rights, "correct_records")) return { ok: false, code: "forbidden" };
      return await (await api()).setConversion(context.userId, data);
    } catch (err) { return saveFailure(err); }
  });
