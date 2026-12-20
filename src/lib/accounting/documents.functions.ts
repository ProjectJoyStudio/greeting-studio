// Project Joy Accounting, financial documents: server functions (Order 35.4). Each one reads the caller's
// rights fresh from the database: the Super Admin always passes, anyone else only with the individual
// permission. Viewing documents never includes downloading, uploading, attaching or correcting, and every
// database function checks the same right again together with the right for the linked record.
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  antivirusSchema, archiveDocumentSchema, cancelUploadSchema, deleteDocumentSchema, documentIdSchema, documentLimitSchema, documentsQuerySchema,
  historyQuerySchema, holdReleaseSchema, holdSetSchema, linkDocumentSchema, partUrlsSchema, registerDocumentSchema, retentionSaveSchema,
  targetsSchema, updateDocumentSchema,
  type DeleteResult, type DocumentDetail, type DocumentSave, type DocumentsData, type DownloadPass, type HistoryPage, type PartUrls,
  type RegisterResult, type RetentionData, type RetentionSaved, type ScanOutcome, type StepResult, type TargetDocs, type UploadPlan,
} from "./documents";
import type { AccountingRead } from "./model";

const rightsApi = () => import("./accounting.server");
const api = () => import("./documents.server");
const lifecycle = () => import("./document-lifecycle.server");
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

/** Opens or continues the upload in parts of a registered document. No file passes through this server. */
export const beginDocumentUploadFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => documentIdSchema.parse(input))
  .handler(async ({ data, context }): Promise<UploadPlan> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "upload_documents");
      return await (await api()).beginDocumentUpload(context.userId, data.id);
    } catch (err) { return saveFailure(err); }
  });

/** Write addresses for a few parts; the right to upload is read again for every batch. */
export const documentPartUrlsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => partUrlsSchema.parse(input))
  .handler(async ({ data, context }): Promise<PartUrls> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "upload_documents");
      return await (await api()).documentPartUrls(context.userId, data.id, data.parts);
    } catch (err) { return saveFailure(err); }
  });

export const assembleDocumentUploadFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => documentIdSchema.parse(input))
  .handler(async ({ data, context }): Promise<DocumentSave> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "upload_documents");
      return await (await api()).assembleDocumentUpload(context.userId, data.id);
    } catch (err) { return saveFailure(err); }
  });

/**
 * One bounded step of the server's own check of the stored file: size, leading bytes and the SHA-256 of the
 * whole file computed from the storage. `done: false` = unfinished; the same call continues it.
 */
export const verifyDocumentUploadFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => documentIdSchema.parse(input))
  .handler(async ({ data, context }): Promise<StepResult> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "upload_documents");
      return await (await api()).verifyDocumentUpload(context.userId, data.id);
    } catch (err) { return saveFailure(err); }
  });

/** One antivirus scan, or its repetition. Without a connected scanner the document stays closed. */
export const scanDocumentFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => documentIdSchema.parse(input))
  .handler(async ({ data, context }): Promise<ScanOutcome> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "upload_documents");
      return await (await api()).scanDocument(context.userId, data.id);
    } catch (err) { return saveFailure(err); }
  });

/** A one-time pass for one download, after the rights to view and to download were read. */
export const documentDownloadPassFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => documentIdSchema.parse(input))
  .handler(async ({ data, context }): Promise<DownloadPass> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "download_documents");
      return await (await api()).documentDownloadPass(context.userId, data.id);
    } catch (err) { return saveFailure(err); }
  });

export const loadDocumentHistoryFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => historyQuerySchema.parse(input))
  .handler(async ({ data, context }): Promise<AccountingRead<HistoryPage>> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "view_documents");
      return { ok: true, data: await (await api()).documentHistory(context.userId, data.id, data.page) };
    } catch (err) { return readFailure(err); }
  });

/** One bounded step of the repair of one document's storage; `done: false` = unfinished, the same call continues it. */
export const recoverDocumentFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => documentIdSchema.parse(input))
  .handler(async ({ data, context }): Promise<StepResult> => {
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

// ---- Order 35.4.2 ----
/** Cancels one unfinished upload. Needs the right to upload, the person's explicit confirmation, and one's own upload or the right to correct. */
export const cancelDocumentUploadFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => cancelUploadSchema.parse(input))
  .handler(async ({ data, context }): Promise<DocumentSave> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "upload_documents");
      if (!data.confirmed) return { ok: false, code: "confirmation_required" };
      return await (await lifecycle()).cancelDocumentUpload(context.userId, data.id, data.confirmed);
    } catch (err) { return saveFailure(err); }
  });

/** Moves a document out of the ordinary list, or back. Nothing else about it changes. */
export const archiveDocumentFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => archiveDocumentSchema.parse(input))
  .handler(async ({ data, context }): Promise<DocumentSave> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "correct_documents");
      return await (await lifecycle()).archiveDocument(context.userId, data.id, data.archive, data.reason);
    } catch (err) { return saveFailure(err); }
  });

/** Protection against deletion: the Super Administrator only. */
export const setDocumentHoldFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => holdSetSchema.parse(input))
  .handler(async ({ data, context }): Promise<DocumentSave> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "superAdmin");
      return await (await lifecycle()).setDocumentHold(context.userId, data.id, data.kind, data.reason);
    } catch (err) { return saveFailure(err); }
  });

export const releaseDocumentHoldFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => holdReleaseSchema.parse(input))
  .handler(async ({ data, context }): Promise<DocumentSave> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "superAdmin");
      return await (await lifecycle()).releaseDocumentHold(context.userId, data.holdId, data.reason);
    } catch (err) { return saveFailure(err); }
  });

/** The antivirus switch and the retention rules, for reading. */
export const loadRetentionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AccountingRead<RetentionData>> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "any");
      return { ok: true, data: await (await lifecycle()).retentionData(context.userId) };
    } catch (err) { return readFailure(err); }
  });

/** Retention rules: the Super Administrator only. */
export const saveRetentionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => retentionSaveSchema.parse(input))
  .handler(async ({ data, context }): Promise<RetentionSaved> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "superAdmin");
      return await (await lifecycle()).saveRetention(context.userId, data);
    } catch (err) { return saveFailure(err); }
  });

/** Antivirus scanning on or off: the Super Administrator only. */
export const saveAntivirusFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => antivirusSchema.parse(input))
  .handler(async ({ data, context }): Promise<DocumentSave> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "superAdmin");
      return await (await lifecycle()).saveAntivirus(context.userId, data.enabled);
    } catch (err) { return saveFailure(err); }
  });

/**
 * Permanent deletion of one document's file from both storages: the Super Administrator only, never an
 * individual permission. The reason, the word DELETE, the Super Administrator status and the eligibility are
 * checked here on every call and again in the database.
 */
export const deleteDocumentFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => deleteDocumentSchema.parse(input))
  .handler(async ({ data, context }): Promise<DeleteResult> => {
    try {
      await (await rightsApi()).requireAccounting(context.userId, "superAdmin");
      return await (await lifecycle()).deleteDocument(context.userId, data.id, data.reason, data.confirmation);
    } catch (err) { return saveFailure(err); }
  });
