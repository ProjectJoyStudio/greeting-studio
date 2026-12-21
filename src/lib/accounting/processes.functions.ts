// Project Joy Accounting, automatic processes: server functions (Order 35.7.1). The Super Admin only,
// without any grant; the database checks the same again on every read and every change.
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { AccountingRead, AccountingSave } from "./model";
import { processSchema, type ProcessesData } from "./processes";

const rightsApi = () => import("./accounting.server");
const api = () => import("./processes.server");
const forbidden = (err: unknown) => err instanceof Error && err.message === "forbidden";

export const loadProcessesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AccountingRead<ProcessesData>> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "superAdmin");
      return { ok: true, data: await (await api()).processesData(context.userId) };
    } catch (err) { return { ok: false, code: forbidden(err) ? "forbidden" : "unavailable" }; }
  });

export const saveProcessFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => processSchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingSave> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "superAdmin");
      return await (await api()).saveProcess(context.userId, data);
    } catch (err) { return { ok: false, code: forbidden(err) ? "forbidden" : "failed" }; }
  });
