// Project Joy Accounting server functions (Order 35). Every one reads the caller's rights from the
// database before doing anything: the Super Admin always passes, anyone else only with the individual
// permission granted by the Super Admin. The pages only reflect that.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  NO_ACCOUNTING_RIGHTS, accessSchema, categorySchema, departmentSchema, settingsSchema, sourceSchema,
  type AccessRow, type AccountingHome, type AccountingRead, type AccountingRights, type AccountingSave,
  type AccountingSettingsData, type FoundUser,
} from "./model";

const api = () => import("./accounting.server");
const forbidden = (err: unknown) => err instanceof Error && err.message === "forbidden";
const readFailure = (err: unknown) => ({ ok: false as const, code: forbidden(err) ? ("forbidden" as const) : ("unavailable" as const) });
const saveFailure = (err: unknown) => ({ ok: false as const, code: forbidden(err) ? "forbidden" : "failed" });

/** The caller's own rights, for showing or hiding the menu entry. */
export const loadMyAccountingRightsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AccountingRights> => {
    try { return await (await api()).myAccountingRights(context.userId); } catch { return NO_ACCOUNTING_RIGHTS; }
  });

export const loadAccountingHomeFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AccountingRead<AccountingHome>> => {
    try {
      const lib = await api();
      return { ok: true, data: await lib.accountingHome(await lib.requireAccounting(context.userId, "any")) };
    } catch (err) { return readFailure(err); }
  });

export const loadAccountingSettingsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AccountingRead<AccountingSettingsData>> => {
    try {
      const lib = await api();
      return { ok: true, data: await lib.accountingSettingsData(await lib.requireAccounting(context.userId, "manage_settings")) };
    } catch (err) { return readFailure(err); }
  });

export const saveAccountingSettingsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => settingsSchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingSave> => {
    try {
      const lib = await api();
      await lib.requireAccounting(context.userId, "manage_settings");
      return await lib.saveAccountingSettings(context.userId, data);
    } catch (err) { return saveFailure(err); }
  });

export const saveAccountingCategoryFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => categorySchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingSave> => {
    try {
      const lib = await api();
      await lib.requireAccounting(context.userId, "manage_settings");
      return await lib.saveAccountingCategory(context.userId, data);
    } catch (err) { return saveFailure(err); }
  });

export const saveAccountingDepartmentFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => departmentSchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingSave> => {
    try {
      const lib = await api();
      await lib.requireAccounting(context.userId, "manage_settings");
      return await lib.saveAccountingDepartment(context.userId, data);
    } catch (err) { return saveFailure(err); }
  });

export const saveAccountingSourceFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => sourceSchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingSave> => {
    try {
      const lib = await api();
      await lib.requireAccounting(context.userId, "manage_settings");
      return await lib.saveAccountingSource(context.userId, data);
    } catch (err) { return saveFailure(err); }
  });

// ---- Access management: the Super Admin only ----
export const loadAccountingAccessFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AccountingRead<AccessRow[]>> => {
    try {
      const lib = await api();
      await lib.requireAccounting(context.userId, "superAdmin");
      return { ok: true, data: await lib.listAccountingAccess(context.userId) };
    } catch (err) { return readFailure(err); }
  });

export const findAccountingUserFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ email: z.string().trim().min(3).max(254) }).parse(input))
  .handler(async ({ data, context }): Promise<FoundUser> => {
    try {
      const lib = await api();
      await lib.requireAccounting(context.userId, "superAdmin");
      return await lib.findAccountingUser(context.userId, data.email);
    } catch (err) { return saveFailure(err); }
  });

export const setAccountingAccessFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => accessSchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingSave> => {
    try {
      const lib = await api();
      await lib.requireAccounting(context.userId, "superAdmin");
      return await lib.setAccountingAccess(context.userId, data);
    } catch (err) { return saveFailure(err); }
  });
