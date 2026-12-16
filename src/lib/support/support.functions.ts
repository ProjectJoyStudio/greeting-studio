// Customer support server functions. Every call runs as the signed-in customer, so the
// database's own-rows rules decide what can be read; writes go through the checked
// database functions, which take the customer's ID from the session.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  isSupportStatus, SUPPORT_ACTIVE, SUPPORT_BODY_MAX, SUPPORT_DONE, SUPPORT_MESSAGES_PAGE, SUPPORT_PAGE_SIZE, SUPPORT_SUBJECT_MAX,
  type SupportAttachment, type SupportAuthor, type SupportDetailResult, type SupportEarlierResult, type SupportListResult,
  type SupportMessage, type SupportSendError, type SupportSendResult, type SupportSummary, type SupportUploadResult,
} from "./model";

const LANGUAGES = ["en", "ru", "uk", "pl", "de", "fr"] as const;
const SUMMARY = "id, reference, subject, status, last_message_at, last_message_preview, customer_unread_count, created_at";
type SummaryRow = {
  id: string; reference: string; subject: string; status: string; last_message_at: string;
  last_message_preview: string | null; customer_unread_count: number; created_at: string;
};

const summary = (row: SummaryRow): SupportSummary => ({
  id: row.id, reference: row.reference, subject: row.subject,
  status: isSupportStatus(row.status) ? row.status : "open",
  lastMessageAt: row.last_message_at, preview: row.last_message_preview ?? "",
  unread: row.customer_unread_count, createdAt: row.created_at,
});

function sendError(message: string): SupportSendError {
  if (message.includes("support_closed")) return "closed";
  if (message.includes("support_not_found")) return "not_found";
  if (message.includes("support_invalid")) return "invalid";
  return "failed";
}

export const listSupportRequestsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ scope: z.enum(["active", "done"]), offset: z.number().int().min(0).max(100000) }).parse(input))
  .handler(async ({ data, context }): Promise<SupportListResult> => {
    const rows = await context.supabase.from("support_requests").select(SUMMARY)
      .eq("user_id", context.userId).in("status", data.scope === "active" ? SUPPORT_ACTIVE : SUPPORT_DONE)
      .order("last_message_at", { ascending: false }).order("id", { ascending: false })
      .range(data.offset, data.offset + SUPPORT_PAGE_SIZE);
    if (rows.error) return { ok: false };
    const list = rows.data ?? [];
    return { ok: true, items: list.slice(0, SUPPORT_PAGE_SIZE).map(summary), hasMore: list.length > SUPPORT_PAGE_SIZE };
  });

type Db = { from: (table: "support_messages" | "support_attachments") => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

/** One page of a conversation, newest last, with the files of those messages. */
async function messagesPage(db: Db, requestId: string, before: number | null): Promise<{ messages: SupportMessage[]; hasEarlier: boolean } | null> {
  let query = db.from("support_messages").select("id, seq, author_type, body, created_at")
    .eq("request_id", requestId).eq("internal", false).order("seq", { ascending: false }).limit(SUPPORT_MESSAGES_PAGE + 1);
  if (before !== null) query = query.lt("seq", before);
  const rows = await query;
  if (rows.error) return null;
  const all = (rows.data ?? []) as Array<{ id: string; seq: number; author_type: string; body: string; created_at: string }>;
  const page = all.slice(0, SUPPORT_MESSAGES_PAGE).reverse();
  const files = new Map<string, SupportAttachment[]>();
  if (page.length) {
    const found = await db.from("support_attachments").select("id, message_id, file_name, content_type, size_bytes")
      .in("message_id", page.map((m) => m.id)).eq("status", "stored").order("created_at");
    if (found.error) return null;
    for (const f of (found.data ?? []) as Array<{ id: string; message_id: string; file_name: string; content_type: string; size_bytes: number }>) {
      const list = files.get(f.message_id) ?? [];
      list.push({ id: f.id, name: f.file_name, type: f.content_type, size: Number(f.size_bytes) });
      files.set(f.message_id, list);
    }
  }
  return {
    hasEarlier: all.length > SUPPORT_MESSAGES_PAGE,
    messages: page.map((m) => ({
      id: m.id, seq: Number(m.seq), author: m.author_type as SupportAuthor, body: m.body, createdAt: m.created_at,
      attachments: files.get(m.id) ?? [],
    })),
  };
}

export const loadSupportRequestFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<SupportDetailResult> => {
    const db = context.supabase;
    const found = await db.from("support_requests").select(`${SUMMARY}, section, error_reference`)
      .eq("id", data.id).eq("user_id", context.userId).maybeSingle();
    if (found.error) return { ok: false, code: "failed" };
    if (!found.data) return { ok: false, code: "not_found" };
    const page = await messagesPage(db as unknown as Db, data.id, null);
    if (!page) return { ok: false, code: "failed" };
    // Opening the conversation is what marks its messages as read.
    if (found.data.customer_unread_count > 0) await db.rpc("support_mark_read", { _request: data.id });
    return {
      ok: true,
      request: { ...summary(found.data), unread: 0, section: found.data.section, errorReference: found.data.error_reference, ...page },
    };
  });

export const loadEarlierSupportMessagesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id: z.string().uuid(), before: z.number().int().positive() }).parse(input))
  .handler(async ({ data, context }): Promise<SupportEarlierResult> => {
    const page = await messagesPage(context.supabase as unknown as Db, data.id, data.before);
    return page ? { ok: true, ...page } : { ok: false };
  });

export const supportUnreadFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ unread: number }> => {
    const rows = await context.supabase.from("support_requests").select("customer_unread_count")
      .eq("user_id", context.userId).gt("customer_unread_count", 0).limit(200);
    return { unread: (rows.data ?? []).reduce((total, row) => total + row.customer_unread_count, 0) };
  });

const contextInput = z.object({
  section: z.string().max(60),
  page: z.string().max(300),
  project: z.string().max(80).optional(),
  order: z.string().max(80).optional(),
  generation: z.string().max(80).optional(),
  error: z.string().regex(/^PJ-[A-Z0-9]{6}$/).optional(),
});

export const createSupportRequestFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    key: z.string().uuid(),
    subject: z.string().trim().min(1).max(SUPPORT_SUBJECT_MAX),
    body: z.string().trim().max(SUPPORT_BODY_MAX),
    language: z.enum(LANGUAGES),
    context: contextInput,
    withFiles: z.boolean(),
  }).parse(input))
  .handler(async ({ data, context }): Promise<SupportSendResult> => {
    const result = await context.supabase.rpc("support_create_request", {
      _key: data.key, _subject: data.subject, _body: data.body, _language: data.language, _context: data.context, _with_files: data.withFiles,
    });
    if (result.error) return { ok: false, code: sendError(result.error.message) };
    const row = result.data as { request_id?: string; message_id?: string; reference?: string } | null;
    if (!row?.request_id || !row.message_id) return { ok: false, code: "failed" };
    return { ok: true, requestId: row.request_id, messageId: row.message_id, reference: row.reference ?? null };
  });

export const sendSupportMessageFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    requestId: z.string().uuid(),
    key: z.string().uuid(),
    body: z.string().trim().max(SUPPORT_BODY_MAX),
    language: z.enum(LANGUAGES),
    withFiles: z.boolean(),
  }).parse(input))
  .handler(async ({ data, context }): Promise<SupportSendResult> => {
    const result = await context.supabase.rpc("support_send_message", {
      _request: data.requestId, _key: data.key, _body: data.body, _language: data.language, _with_files: data.withFiles,
    });
    if (result.error) return { ok: false, code: sendError(result.error.message) };
    const row = result.data as { message_id?: string } | null;
    if (!row?.message_id) return { ok: false, code: "failed" };
    return { ok: true, requestId: data.requestId, messageId: row.message_id, reference: null };
  });

export const resolveSupportRequestFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: boolean }> => {
    const result = await context.supabase.rpc("support_resolve_request", { _request: data.id });
    return { ok: !result.error };
  });

export const uploadSupportAttachmentFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => {
    if (!(input instanceof FormData)) throw new Error("invalid_upload");
    const file = input.get("file");
    if (!(file instanceof File)) throw new Error("invalid_upload");
    return { ...z.object({ messageId: z.string().uuid(), key: z.string().uuid() }).parse({ messageId: input.get("messageId"), key: input.get("key") }), file };
  })
  .handler(async ({ data, context }): Promise<SupportUploadResult> => {
    // Read as the customer: only an own, customer-written message in an own request passes.
    const message = await context.supabase.from("support_messages").select("id, request_id, author_type, author_id").eq("id", data.messageId).maybeSingle();
    if (!message.data || message.data.author_type !== "customer" || message.data.author_id !== context.userId) return { ok: false, code: "failed" };
    const request = await context.supabase.from("support_requests").select("id, status")
      .eq("id", message.data.request_id).eq("user_id", context.userId).maybeSingle();
    if (!request.data) return { ok: false, code: "failed" };
    if (request.data.status === "closed") return { ok: false, code: "closed" };
    const { storeSupportAttachment } = await import("./files.server");
    return storeSupportAttachment({ userId: context.userId, requestId: request.data.id, messageId: data.messageId, clientKey: data.key, file: data.file });
  });

export const supportAttachmentUrlFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true; url: string } | { ok: false }> => {
    const own = await context.supabase.from("support_attachments").select("id").eq("id", data.id).eq("owner_user_id", context.userId).maybeSingle();
    if (!own.data) return { ok: false };
    const { supportAttachmentUrl } = await import("./files.server");
    const url = await supportAttachmentUrl(data.id, context.userId);
    return url ? { ok: true, url } : { ok: false };
  });
