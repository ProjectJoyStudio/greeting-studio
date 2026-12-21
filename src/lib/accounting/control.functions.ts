// Project Joy Accounting, Financial Control: server functions (Order 35.6). Each one reads the caller's
// rights fresh from the database: the Super Admin always passes, anyone else only with the individual
// permission. Viewing never includes changing the settings.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { controlQuerySchema, controlSettingsSchema, type ControlData, type ControlRun } from "./control";
import type { AccountingRead, AccountingSave } from "./model";

const rightsApi = () => import("./accounting.server");
const api = () => import("./control.server");
const forbidden = (err: unknown) => err instanceof Error && err.message === "forbidden";

export const loadControlFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => controlQuerySchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingRead<ControlData>> => {
    try {
      const rights = await (await rightsApi()).requireAccounting(context.userId, "view_control");
      return { ok: true, data: await (await api()).controlData(context.userId, rights, data) };
    } catch (err) { return { ok: false, code: forbidden(err) ? "forbidden" : "unavailable" }; }
  });

export const saveControlSettingsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => controlSettingsSchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingSave> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "manage_control");
      return await (await api()).saveControlSettings(context.userId, data);
    } catch (err) { return { ok: false, code: forbidden(err) ? "forbidden" : "failed" }; }
  });

export const acknowledgeControlWarningFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ warningId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<AccountingSave> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "view_control");
      return await (await api()).acknowledgeWarning(context.userId, data.warningId);
    } catch (err) { return { ok: false, code: forbidden(err) ? "forbidden" : "failed" }; }
  });

/** "Check now": the same run the scheduler would make, started by a person who may view Financial Control. */
export const runControlFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ControlRun> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "view_control");
      return await (await api()).runControl(context.userId);
    } catch (err) { return { ok: false, code: forbidden(err) ? "forbidden" : "unavailable" }; }
  });
