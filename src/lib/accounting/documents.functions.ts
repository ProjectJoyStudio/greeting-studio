// Project Joy Accounting, financial documents: server functions (Order 35.4). Each one reads the caller's
// rights fresh from the database: the Super Admin always passes, anyone else only with the individual
// permission. Viewing documents never includes downloading, uploading, attaching or correcting, and every
// database function checks the same right again together with the right for the linked record.
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  DOCUMENT_HARD_MAX_MB, MB, documentIdSchema, documentLimitSchema, documentsQuerySchema, linkDocumentSchema, registerDocumentSchema,
  targetsSchema, updateDocumentSchema,
  type DocumentDetail, type DocumentSave, type DocumentsData, type RegisterResult, type TargetDocs,
} from "./documents";
import type { AccountingRead } from "./model";

const rightsApi = () => import("./accounting.server");
const api = () => import("./documents.server");
const forbidden = (err: unknown) => err instanceof Error && err.message === "forbidden";
const readFailure = (err: unknown) => ({ ok: false as const, code: forbidden(err) ? ("forbidden" as const) : ("unavailable" as const) });
const saveFailure = (err: unknown) => ({ ok: false as const, code: forbidden(err) ? "forbidden" : "failed" });

export const loadDocumentsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => documentsQuerySchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingRead<DocumentsData>> => {
    try {
      const rights = await (await rightsApi()).requireAccounting(context.userId, "view_documents");
      return { ok: true, data: await (await api()).documentsData(context.userId, rights, data.filter, data.page) };
    } catch (err) { return readFailure(err); }
  });

export const loadDocumentFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => documentIdSchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingRead<DocumentDetail>> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "view_documents");
      return { ok: true, data: await (await api()).documentDetail(context.userId, data.id) };
    } catch (err) { return readFailure(err); }
  });

/** The supporting documents of the records a page shows. Any accounting right opens the call; each record is checked on its own. */
export const loadRecordDocumentsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => targetsSchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingRead<TargetDocs[]>> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "any");
      return { ok: true, data: await (await api()).documentsForTargets(context.userId, data.targets) };
    } catch (err) { return readFailure(err); }
  });

export const registerDocumentFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => registerDocumentSchema.parse(input))
  .handler(async ({ data, context }): Promise<RegisterResult> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "upload_documents");
      return await (await api()).registerDocument(context.userId, data);
    } catch (err) { return saveFailure(err); }
  });

/** The file itself, sent once with the document's id; the server compares it with the registered facts before storing. */
export const storeDocumentFileFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => {
    if (!(input instanceof FormData)) throw new Error("invalid_upload");
    const file = input.get("file");
    if (!(file instanceof File) || file.size < 1 || file.size > DOCUMENT_HARD_MAX_MB * MB) throw new Error("invalid_upload");
    return { ...documentIdSchema.parse({ id: input.get("id") }), file };
  })
  .handler(async ({ data, context }): Promise<DocumentSave> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "upload_documents");
      return await (await api()).storeDocumentFile(context.userId, data.id, data.file);
    } catch (err) { return saveFailure(err); }
  });

export const recoverDocumentFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => documentIdSchema.parse(input))
  .handler(async ({ data, context }): Promise<DocumentSave> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "upload_documents");
      return await (await api()).recoverDocument(context.userId, data.id);
    } catch (err) { return saveFailure(err); }
  });

export const updateDocumentFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => updateDocumentSchema.parse(input))
  .handler(async ({ data, context }): Promise<DocumentSave> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "correct_documents");
      return await (await api()).updateDocument(context.userId, data);
    } catch (err) { return saveFailure(err); }
  });

export const linkDocumentFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => linkDocumentSchema.parse(input))
  .handler(async ({ data, context }): Promise<DocumentSave> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "link_documents");
      return await (await api()).linkDocument(context.userId, data);
    } catch (err) { return saveFailure(err); }
  });

export const saveDocumentLimitFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => documentLimitSchema.parse(input))
  .handler(async ({ data, context }): Promise<DocumentSave> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "manage_settings");
      return await (await api()).saveDocumentLimit(context.userId, data.maxMb);
    } catch (err) { return saveFailure(err); }
  });
