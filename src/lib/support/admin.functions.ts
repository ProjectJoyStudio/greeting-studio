// Customer support administration server functions (order 21). Every one checks the
// caller on the server (support_staff: Admin and Super Admin). Replies and status
// changes run as the administrator, so the database checks the role again and records
// who did it.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { SUP_FILTERS, type SupResult, type SupportAdminRights } from "./admin-model";
import { SUPPORT_BODY_MAX, type SupportUploadResult } from "./model";

const api = () => import("./admin.server");
type Lib = Awaited<ReturnType<typeof api>>;

function codeOf(message: string): Exclude<SupResult<never>, { ok: true }>["code"] {
  if (message === "forbidden" || message.includes("support_forbidden")) return "forbidden";
  if (message.includes("support_closed")) return "closed";
  if (message.includes("support_invalid")) return "invalid";
  if (message.includes("support_not_found") || message === "not_found") return "not_found";
  return "unavailable";
}

async function guarded<T>(userId: string, run: (lib: Lib) => Promise<T>): Promise<SupResult<T>> {
  try {
    const lib = await api();
    await lib.requireSupportStaff(userId);
    return { ok: true, data: await run(lib) };
  } catch (err) {
    return { ok: false, code: codeOf(err instanceof Error ? err.message : "") };
  }
}

const id = z.string().uuid();
const page = z.number().int().min(1).max(100000);
const q = z.string().trim().max(60).regex(/^[A-Za-z0-9-]*$/).optional();

/** The caller's own rights, for showing or hiding the admin entry. */
export const loadMySupportAdminRights = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<SupportAdminRights> => {
    try { return await (await api()).supportAdminRights(context.userId); } catch { return { allowed: false }; }
  });

export const loadSupportOverviewFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => guarded(context.userId, (lib) => lib.supportOverview()));

export const listSupportAdminRequestsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ filter: z.enum(SUP_FILTERS), q, page }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, (lib) => lib.listSupportRequests(data.filter, data.q, data.page)));

export const loadSupportAdminRequestFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, async (lib) => {
    const request = await lib.loadSupportRequest(data.id);
    if (!request) throw new Error("not_found");
    // Opening the conversation is what marks it as read by staff.
    if (request.staffUnread > 0) await context.supabase.rpc("support_admin_mark_read", { _request: data.id });
    return { ...request, staffUnread: 0 };
  }));

export const loadSupportAdminEarlierFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id, before: z.number().int().positive() }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, (lib) => lib.earlierSupportMessages(data.id, data.before)));

export const sendSupportAdminMessageFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ requestId: id, key: id, body: z.string().trim().max(SUPPORT_BODY_MAX), withFiles: z.boolean() }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, async () => {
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
  .handler(async ({ data, context }) => guarded(context.userId, async () => {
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
      await lib.requireSupportStaff(context.userId);
      const target = await lib.supportMessageTarget(data.messageId);
      if (!target) return { ok: false, code: "failed" };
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
      await (await api()).requireSupportStaff(context.userId);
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
  .handler(async ({ data, context }) => guarded(context.userId, (lib) => lib.listSupportCustomers(data.q, data.page)));

export const loadSupportCustomerFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ userId: id, page }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, (lib) => lib.loadSupportCustomer(data.userId, data.page)));

export const listSupportHistoryFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ q, page }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, (lib) => lib.listSupportHistory(data.q, data.page)));
