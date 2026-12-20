// Project Joy Accounting, Charity Accounting server functions (Order 35.3). Each one reads the caller's
// rights fresh from the database: the Super Admin always passes, anyone else only with the individual
// permission. Viewing never includes entering or correcting, and none of these rights gives anything in
// Charity Management: settings, wallets, collections and public reports stay there.
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  charityCollectionsSchema, charityCorrectionSchema, charityQuerySchema, charityTransferSchema, charityTransfersSchema,
  type CharityData, type CollectionsPage, type TransfersPage,
} from "./charity";
import type { AccountingRead, AccountingSave } from "./model";

const rightsApi = () => import("./accounting.server");
const api = () => import("./charity.server");
const forbidden = (err: unknown) => err instanceof Error && err.message === "forbidden";
const readFailure = (err: unknown) => ({ ok: false as const, code: forbidden(err) ? ("forbidden" as const) : ("unavailable" as const) });
const saveFailure = (err: unknown) => ({ ok: false as const, code: forbidden(err) ? "forbidden" : "failed" });

export const loadCharityAccountingFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => charityQuerySchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingRead<CharityData>> => {
    try {
      const rights = await (await rightsApi()).requireAccounting(context.userId, "view_charity");
      return { ok: true, data: await (await api()).charityData(context.userId, rights, data) };
    } catch (err) { return readFailure(err); }
  });

export const loadCharityCollectionsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => charityCollectionsSchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingRead<CollectionsPage>> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "view_charity");
      return { ok: true, data: await (await api()).charityCollections(context.userId, data.page, data.search) };
    } catch (err) { return readFailure(err); }
  });

export const loadCharityTransfersFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => charityTransfersSchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingRead<TransfersPage>> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "view_charity_details");
      return { ok: true, data: await (await api()).charityTransfers(context.userId, data) };
    } catch (err) { return readFailure(err); }
  });

export const addCharityTransferFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => charityTransferSchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingSave> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "edit_records");
      return await (await api()).addCharityTransfer(context.userId, data);
    } catch (err) { return saveFailure(err); }
  });

export const correctCharityTransferFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => charityCorrectionSchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingSave> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "correct_records");
      return await (await api()).correctCharityTransfer(context.userId, data);
    } catch (err) { return saveFailure(err); }
  });
