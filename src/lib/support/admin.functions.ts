// Customer support administration server functions (orders 21–22). Every one checks
// the caller's individual rights on the server, fresh on each call. Replies, status,
// priority and assignment changes run as the staff member, so the database checks the
// permission again and records who did it.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { SUP_FILTERS, type SupCode, type SupResult } from "./admin-model";
import { NO_DESK, SUP_AVAILABILITY, SUP_PERMS, SUP_PRIORITIES, SUP_QUEUES, SUP_DISPLAY_MAX, SUP_LIMIT_MAX, SUP_NAME_MAX, type SupDesk } from "./operators-model";
import type { SupportNeed } from "./admin.server";
import { SUPPORT_BODY_MAX, type SupportUploadResult } from "./model";

const api = () => import("./admin.server");
type Lib = Awaited<ReturnType<typeof api>>;

function codeOf(message: string): SupCode {
  if (message === "forbidden" || message.includes("support_forbidden")) return "forbidden";
  if (message.includes("support_closed")) return "closed";
  if (message.includes("support_invalid")) return "invalid";
  if (message.includes("support_not_found") || message === "not_found") return "not_found";
  if (message.includes("support_taken")) return "taken";
  if (message.includes("support_limit")) return "limit";
  if (message.includes("support_not_assigned")) return "not_assigned";
  if (message.includes("support_not_operator")) return "not_operator";
  if (message.includes("support_no_account")) return "no_account";
  if (message.includes("support_target")) return "target";
  return "unavailable";
}

async function guarded<T>(userId: string, need: SupportNeed, run: (lib: Lib, desk: SupDesk) => Promise<T>): Promise<SupResult<T>> {
  try {
    const lib = await api();
    const desk = await lib.requireSupport(userId, need);
    return { ok: true, data: await run(lib, desk) };
  } catch (err) {
    return { ok: false, code: codeOf(err instanceof Error ? err.message : "") };
  }
}
/** Runs a checked database function as the caller and turns its refusal into a code. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function act(call: PromiseLike<{ data: any; error: { message: string } | null }>): Promise<any> {
  const result = await call;
  if (result.error) throw new Error(result.error.message);
  return result.data;
}

const id = z.string().uuid();
const page = z.number().int().min(1).max(100000);
const q = z.string().trim().max(60).regex(/^[A-Za-z0-9-]*$/).optional();

/**
 * The caller's own rights, operator record and counters. `present` is the presence
 * heartbeat of an open support page; nothing else keeps an operator "connected".
 */
export const loadSupportDeskFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ present: z.boolean() }).parse(input))
  .handler(async ({ data, context }): Promise<SupDesk> => {
    try { return await (await api()).supportDesk(context.userId, data.present); } catch { return NO_DESK; }
  });

export const loadSupportOverviewFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => guarded(context.userId, "all", (lib) => lib.supportOverview(context.userId)));

export const listSupportAdminRequestsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ filter: z.enum(SUP_FILTERS), q, page }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, "all", (lib) => lib.listSupportRequests(context.userId, data.filter, data.q, data.page)));

export const loadSupportAdminRequestFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, { open: data.id }, async (lib, desk) => {
    const request = await lib.loadSupportRequest(context.userId, desk, data.id);
    if (!request) throw new Error("not_found");
    // Opening the conversation is what marks it as read by this staff member only.
    if (request.staffUnread > 0) await context.supabase.rpc("support_admin_mark_read", { _request: data.id });
    return { ...request, staffUnread: 0 };
  }));

export const loadSupportAdminEarlierFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id, before: z.number().int().positive() }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, { open: data.id }, (lib) => lib.earlierSupportMessages(data.id, data.before)));

export const sendSupportAdminMessageFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ requestId: id, key: id, body: z.string().trim().max(SUPPORT_BODY_MAX), withFiles: z.boolean() }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, { open: data.requestId }, async () => {
    const result = await context.supabase.rpc("support_admin_send_message", {
      _request: data.requestId, _key: data.key, _body: data.body, _with_files: data.withFiles,
    });
    if (result.error) throw new Error(result.error.message);
    const row = result.data as { message_id?: string } | null;
    if (!row?.message_id) throw new Error("unavailable");
    return { messageId: row.message_id };
  }));

export const setSupportAdminStatusFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id, status: z.enum(["open", "in_progress", "waiting_customer", "resolved", "closed"]) }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, { open: data.id }, async () => {
    const result = await context.supabase.rpc("support_admin_set_status", { _request: data.id, _status: data.status });
    if (result.error) throw new Error(result.error.message);
    return { status: data.status };
  }));

export const uploadSupportAdminAttachmentFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => {
    if (!(input instanceof FormData)) throw new Error("invalid_upload");
    const file = input.get("file");
    if (!(file instanceof File)) throw new Error("invalid_upload");
    return { ...z.object({ messageId: id, key: id }).parse({ messageId: input.get("messageId"), key: input.get("key") }), file };
  })
  .handler(async ({ data, context }): Promise<SupportUploadResult> => {
    try {
      const lib = await api();
      const target = await lib.supportMessageTarget(data.messageId, context.userId);
      if (!target) return { ok: false, code: "failed" };
      await lib.requireSupport(context.userId, { open: target.requestId });
      if (target.status === "closed") return { ok: false, code: "closed" };
      const { storeSupportAttachment } = await import("./files.server");
      return await storeSupportAttachment({
        ownerId: target.ownerId, uploadedBy: "operator", requestId: target.requestId, messageId: data.messageId, clientKey: data.key, file: data.file,
      });
    } catch {
      return { ok: false, code: "failed" };
    }
  });

export const supportAdminAttachmentUrlFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true; url: string } | { ok: false }> => {
    try {
      const lib = await api();
      const requestId = await lib.supportAttachmentRequest(data.id);
      if (!requestId) return { ok: false };
      await lib.requireSupport(context.userId, { open: requestId });
      const { supportAttachmentUrl } = await import("./files.server");
      const url = await supportAttachmentUrl(data.id, null);
      return url ? { ok: true, url } : { ok: false };
    } catch {
      return { ok: false };
    }
  });

export const listSupportCustomersFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ q, page }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, "history", (lib) => lib.listSupportCustomers(context.userId, data.q, data.page)));

export const loadSupportCustomerFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ userId: id, page }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, "history", (lib, desk) => lib.loadSupportCustomer(context.userId, desk, data.userId, data.page)));

export const listSupportHistoryFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ q, page }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, "all", (lib) => lib.listSupportHistory(data.q, data.page)));

// ---- Operator workspace, availability and assignment (order 22) ----

export const listSupportDeskFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ queue: z.enum(SUP_QUEUES), page }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, "staff", async (lib, desk) => (
    data.queue === "transferred"
      ? { kind: "transfers" as const, page: await lib.listDeskTransfers(context.userId, desk, data.page) }
      : { kind: "requests" as const, page: await lib.listDeskRequests(context.userId, desk, data.queue, data.page) }
  )));

export const setSupportAvailabilityFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ status: z.enum(SUP_AVAILABILITY) }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, "staff", async () => {
    await act(context.supabase.rpc("support_set_availability", { _status: data.status }));
    return { status: data.status };
  }));

export const acceptSupportRequestFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, { open: data.id }, async () => {
    await act(context.supabase.rpc("support_accept_request", { _request: data.id }));
    return { accepted: true };
  }));

export const transferSupportRequestFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id, to: id }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, { open: data.id }, async () => {
    await act(context.supabase.rpc("support_transfer_request", { _request: data.id, _to: data.to }));
    return { transferred: true };
  }));

/** Manual assignment; `to: null` returns the request to the free queue. */
export const assignSupportRequestFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id, to: id.nullable() }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, "all", async () => {
    await act(context.supabase.rpc("support_assign_request", { _request: data.id, _to: data.to as string }));
    return { assigned: true };
  }));

export const setSupportPriorityFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id, priority: z.enum(SUP_PRIORITIES) }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, { open: data.id }, async () => {
    await act(context.supabase.rpc("support_admin_set_priority", { _request: data.id, _priority: data.priority }));
    return { priority: data.priority };
  }));

/** People a request can be given to. Shown only to staff who may transfer or assign. */
export const listSupportOperatorChoicesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => guarded(context.userId, "staff", async (_lib, desk) => {
    if (!desk.seesAll && !desk.permissions.includes("transfer_requests")) throw new Error("forbidden");
    return (await import("./operators.server")).operatorChoices();
  }));

// ---- Operators and Permissions: Super Admin only ----

export const listSupportOperatorsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => guarded(context.userId, "super", async () => (await import("./operators.server")).listOperators()));

export const loadSupportOperatorFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ userId: id }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, "super", async () => (await import("./operators.server")).loadOperator(data.userId)));

export const saveSupportOperatorFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    userId: id,
    employeeName: z.string().trim().min(1).max(SUP_NAME_MAX),
    displayName: z.string().trim().min(1).max(SUP_DISPLAY_MAX),
    jobTitle: z.string().trim().max(SUP_NAME_MAX),
    permissions: z.array(z.enum(SUP_PERMS)).max(SUP_PERMS.length),
    products: z.array(z.string().regex(/^[a-z_]{1,40}$/)).max(40),
    maxActive: z.number().int().min(1).max(SUP_LIMIT_MAX).nullable(),
    active: z.boolean(),
  }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, "super", async () => {
    const saved = await act(context.supabase.rpc("support_operator_save", {
      _user: data.userId, _employee_name: data.employeeName, _display_name: data.displayName, _job_title: data.jobTitle,
      _permissions: data.permissions, _products: data.products, _max_active: data.maxActive as number, _active: data.active,
    })) as { action?: string; released?: number } | null;
    return { action: String(saved?.action ?? "updated"), released: Number(saved?.released ?? 0) };
  }));

export const saveSupportSettingsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ autoAssign: z.boolean(), defaultMax: z.number().int().min(1).max(SUP_LIMIT_MAX) }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, "super", async () => {
    await act(context.supabase.rpc("support_settings_save", { _auto_assign: data.autoAssign, _default_max: data.defaultMax }));
    return { saved: true };
  }));
