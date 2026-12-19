// AI Content Marking Management server functions (order 31). Every one checks the caller on the
// server: viewing needs Super Admin, Admin, or an Editor holding view_ai_marking; settings,
// engines, expenses, limits, retries and batches need Admin or Super Admin. The pages only reflect
// that. Nothing here switches processing, enforcement or scheduling on: the database forbids it.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  BACKLOG_BOUNDS, CONFIG_SECTIONS, MARK_REF, NO_MARK_ADMIN_RIGHTS, QUEUE_VIEWS, RECORD_OUTCOMES, RECORD_STATUSES,
  type ActionResult, type MarkAdminRights, type MarkGrantRow, type MarkResult, type SaveResult,
} from "./admin-model";

const api = () => import("./admin.server");
type Lib = Awaited<ReturnType<typeof api>>;

async function guarded<T>(userId: string, need: "view" | "manage", run: (lib: Lib) => Promise<T>): Promise<MarkResult<T>> {
  try {
    const lib = await api();
    if (need === "manage") await lib.requireMarkManage(userId); else await lib.requireMarkView(userId);
    return { ok: true, data: await run(lib) };
  } catch (err) {
    return { ok: false, code: err instanceof Error && err.message === "forbidden" ? "forbidden" : "unavailable" };
  }
}
/** A change. The database function checks the administrator once more and writes the audit record. */
async function managed(userId: string, run: (lib: Lib) => Promise<ActionResult>): Promise<ActionResult> {
  try {
    const lib = await api();
    await lib.requireMarkManage(userId);
    return await run(lib);
  } catch (err) {
    return { ok: false, code: err instanceof Error && err.message === "forbidden" ? "forbidden" : "failed" };
  }
}

const id = z.string().uuid();
const moment = z.string().datetime({ offset: true }).nullable();
const page = z.number().int().min(1).max(100000);
const word = z.string().regex(/^[a-z_]{1,40}$/).nullable();
const ref = z.string().regex(MARK_REF).nullable();

/** The caller's own rights, for showing or hiding the admin entry and the controls. */
export const loadMyMarkingAdminRights = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<MarkAdminRights> => {
    try { return await (await api()).markAdminRights(context.userId); } catch { return NO_MARK_ADMIN_RIGHTS; }
  });

export const loadMarkStatsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ from: moment, to: moment }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, "view", (lib) => lib.markStats(data.from, data.to)));

export const loadMarkMonitorFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => guarded(context.userId, "view", (lib) => lib.markMonitor()));

export const loadMarkSettingsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => guarded(context.userId, "view", (lib) => lib.markSettings()));

export const loadMarkEnginesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => guarded(context.userId, "view", (lib) => lib.markEngines()));

export const loadMarkSecurityFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => guarded(context.userId, "view", (lib) => lib.markSecurity()));

/** Expenses are financial data: Admin and Super Admin only. */
export const loadMarkExpensesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ from: moment, to: moment }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, "manage", (lib) => lib.markExpenses(data.from, data.to)));

/** One saved section (appearance, rules, engines, finance). Its shape is checked again in admin.server.ts and in the database. */
export const saveMarkConfigFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    section: z.enum(CONFIG_SECTIONS), value: z.record(z.string(), z.unknown()), expectedVersion: z.number().int().min(0).max(1_000_000),
  }).parse(input))
  .handler(async ({ data, context }): Promise<SaveResult> => {
    try {
      const lib = await api();
      await lib.requireMarkManage(context.userId);
      return await lib.saveMarkConfig(context.userId, data.section, data.value, data.expectedVersion);
    } catch (err) {
      return { ok: false, code: err instanceof Error && err.message === "forbidden" ? "forbidden" : "failed" };
    }
  });

export const listMarkRecordsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    user: id.nullable(), ref, product: word, provider: ref, model: ref, media: word,
    status: z.enum(RECORD_STATUSES).nullable(), outcome: z.enum(RECORD_OUTCOMES).nullable(), from: moment, to: moment, page,
  }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, "view", (lib) => lib.listMarkRecords(data, data.page)));

export const loadMarkRecordFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ recordId: id }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, "view", (lib) => lib.markRecord(data.recordId)));

export const loadMarkQueueFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ view: z.enum(QUEUE_VIEWS), page }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, "view", (lib) => lib.markQueue(data.view, data.page)));

export const retryMarkJobFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ jobId: id }).parse(input))
  .handler(async ({ data, context }) => managed(context.userId, (lib) => lib.retryMarkJob(context.userId, data.jobId)));

export const approveMarkBatchFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    product: word, limit: z.number().int().min(1).max(BACKLOG_BOUNDS.batchMax), concurrency: z.number().int().min(1).max(BACKLOG_BOUNDS.concurrency),
    costLimit: z.number().min(0).max(BACKLOG_BOUNDS.costLimit), note: z.string().trim().max(500).nullable(),
  }).parse(input))
  .handler(async ({ data, context }) => managed(context.userId, (lib) => lib.approveMarkBatch(context.userId, data)));

export const pauseMarkBatchFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ batchId: id, paused: z.boolean() }).parse(input))
  .handler(async ({ data, context }) => managed(context.userId, (lib) => lib.pauseMarkBatch(context.userId, data.batchId, data.paused)));

export const saveMarkBacklogLimitsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    batchMax: z.number().int().min(1).max(BACKLOG_BOUNDS.batchMax), concurrency: z.number().int().min(1).max(BACKLOG_BOUNDS.concurrency),
    costLimit: z.number().min(0).max(BACKLOG_BOUNDS.costLimit),
  }).parse(input))
  .handler(async ({ data, context }) => managed(context.userId, (lib) => lib.saveMarkBacklogLimits(context.userId, data)));

/** Super Admin only: which Editors hold the viewing permission. */
export const loadMarkGrantsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: boolean; rows: MarkGrantRow[] }> => {
    try {
      const lib = await api();
      if (!(await lib.markAdminRights(context.userId)).superAdmin) return { ok: false, rows: [] };
      return { ok: true, rows: await lib.listMarkGrants() };
    } catch {
      return { ok: false, rows: [] };
    }
  });

/** Grants or revokes the viewing permission. Only a Super Admin, never for their own account. */
export const setMarkGrantFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ userId: id, grant: z.boolean() }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: boolean }> => {
    try {
      const lib = await api();
      if (!(await lib.markAdminRights(context.userId)).superAdmin || data.userId === context.userId) return { ok: false };
      await lib.setMarkGrant(context.userId, data.userId, data.grant);
      return { ok: true };
    } catch {
      return { ok: false };
    }
  });

// ---- Order 32 ----

/** Reached expense warnings and the caller's unread notifications of them. Financial data: Admin and Super Admin only. */
export const loadMarkWarningsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => guarded(context.userId, "manage", (lib) => lib.markWarnings(context.userId)));

export const acknowledgeMarkWarningFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ warningId: id }).parse(input))
  .handler(async ({ data, context }) => managed(context.userId, (lib) => lib.acknowledgeMarkWarning(context.userId, data.warningId)));

/** Confirms a file a stricter rule sent to review. It is then marked by the central rules; nothing is released here. */
export const confirmMarkReviewFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ recordId: id }).parse(input))
  .handler(async ({ data, context }) => managed(context.userId, (lib) => lib.confirmMarkReview(context.userId, data.recordId)));

/**
 * Asks the marking worker what its installation can do and stores the signed answer. The only
 * place of this section that contacts the worker, and only when an administrator presses the button.
 */
export const checkMarkWorkerFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => managed(context.userId, (lib) => lib.checkMarkWorker(context.userId)));

// ---- Order 32.1 ----

/** The saved calculation rates of the marking engines. Financial data: Admin and Super Admin only. */
export const loadMarkRatesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => guarded(context.userId, "manage", (lib) => lib.markRates()));

/** How many catalog pictures have a saved link to the card they were copied from. */
export const loadMarkCatalogOriginsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => guarded(context.userId, "view", (lib) => lib.markCatalogOrigins()));

/**
 * Looks, for catalog pictures without a link, for the generated card picture with the identical
 * stored file fingerprint and saves the link. Started only by this button; it reads records and
 * the site's own stored files, changes no file and starts no processing.
 */
export const recoverMarkCatalogOriginsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => guarded(context.userId, "manage", (lib) => lib.recoverMarkCatalogOrigins(context.userId)));
