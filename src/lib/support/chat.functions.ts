// Internal staff communication (order 23): the internal chat, shared request references,
// requests for help and internal notes on a support request. Every function checks the
// caller's individual permission on the server, fresh on each call; writes run as the
// employee, so the database checks again and records the author. Nothing here is ever
// reachable from the customer side.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supCodeOf, type SupResult } from "./admin-model";
import { CHAT_SEARCH_MAX, parseChatReference } from "./chat-model";
import { SUPPORT_BODY_MAX, type SupportUploadResult } from "./model";
import type { SupDesk } from "./operators-model";

const api = () => import("./chat.server");
type Lib = Awaited<ReturnType<typeof api>>;

/** Checks the internal chat permission (and, with a chat, that the caller takes part in it) before anything is read. */
async function chatGuard<T>(userId: string, chatId: string | undefined, run: (lib: Lib, desk: SupDesk) => Promise<T>): Promise<SupResult<T>> {
  try {
    const lib = await api();
    const desk = await lib.requireChat(userId, chatId);
    return { ok: true, data: await run(lib, desk) };
  } catch (err) {
    return { ok: false, code: supCodeOf(err instanceof Error ? err.message : "") };
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function act(call: PromiseLike<{ data: any; error: { message: string } | null }>): Promise<any> {
  const result = await call;
  if (result.error) throw new Error(result.error.message);
  return result.data;
}

const id = z.string().uuid();
const body = z.string().trim().max(SUPPORT_BODY_MAX);

export const listSupportChatsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => chatGuard(context.userId, undefined, async (lib) => ({ chats: await lib.listChats(context.userId) })));

export const searchSupportStaffFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ q: z.string().trim().max(CHAT_SEARCH_MAX) }).parse(input))
  .handler(async ({ data, context }) => chatGuard(context.userId, undefined, (lib) => lib.chatDirectory(context.userId, data.q)));

export const openSupportDirectChatFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ userId: id }).parse(input))
  .handler(async ({ data, context }) => chatGuard(context.userId, undefined, async () => {
    const chatId = await act(context.supabase.rpc("support_chat_open_direct", { _other: data.userId }));
    if (typeof chatId !== "string") throw new Error("unavailable");
    return { chatId };
  }));

export const loadSupportChatFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id }).parse(input))
  .handler(async ({ data, context }) => chatGuard(context.userId, data.id, async (lib, desk) => {
    const chat = await lib.loadChat(context.userId, desk, data.id);
    if (!chat) throw new Error("not_found");
    // Opening the conversation is what marks it as read by this employee only.
    if (chat.chat.unread > 0) await context.supabase.rpc("support_chat_mark_read", { _chat: data.id });
    return { ...chat, chat: { ...chat.chat, unread: 0 } };
  }));

export const loadSupportChatEarlierFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id, before: z.number().int().positive() }).parse(input))
  .handler(async ({ data, context }) => chatGuard(context.userId, data.id, (lib, desk) => lib.earlierChatMessages(context.userId, desk, data.id, data.before)));

/**
 * One internal message. `reference` shares an existing support request ("SUP-100001");
 * with `assist` it asks the reader for help with it. The database refuses a request the
 * sender may not open, and the reference gives the readers no access.
 */
export const sendSupportChatMessageFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    chatId: id, key: id, body, withFiles: z.boolean(), reference: z.string().trim().max(20).optional(), assist: z.boolean().optional(),
  }).parse(input))
  .handler(async ({ data, context }) => chatGuard(context.userId, data.chatId, async (lib) => {
    let requestId: string | null = null;
    if (data.reference) {
      const reference = parseChatReference(data.reference);
      requestId = reference ? await lib.requestIdByReference(reference) : null;
      // An unknown request and one the sender may not open get the same answer.
      if (!requestId) throw new Error("forbidden");
    }
    const row = await act(context.supabase.rpc("support_chat_send", {
      _chat: data.chatId, _key: data.key, _body: data.body, _kind: requestId ? (data.assist ? "assist" : "request") : "text",
      _request: requestId as string, _with_files: data.withFiles,
    })) as { message_id?: string } | null;
    if (!row?.message_id) throw new Error("unavailable");
    return { messageId: row.message_id };
  }));

/**
 * Shares a support request from its own page: into the team chat or to one colleague,
 * as a reference or as a request for help. Returns the conversation it went to.
 */
export const shareSupportRequestFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ requestId: id, to: id.nullable(), key: id, body, assist: z.boolean() }).parse(input))
  .handler(async ({ data, context }) => chatGuard(context.userId, undefined, async (lib) => {
    const chatId = data.to
      ? await act(context.supabase.rpc("support_chat_open_direct", { _other: data.to }))
      : await lib.teamChatId();
    if (typeof chatId !== "string") throw new Error("unavailable");
    await act(context.supabase.rpc("support_chat_send", {
      _chat: chatId, _key: data.key, _body: data.body, _kind: data.assist ? "assist" : "request", _request: data.requestId, _with_files: false,
    }));
    return { chatId };
  }));

export const uploadSupportChatAttachmentFn = createServerFn({ method: "POST" })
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
      // Only the author of the message, and only while still a participant of that conversation.
      const chatId = await lib.chatMessageChat(data.messageId, context.userId);
      if (!chatId) return { ok: false, code: "failed" };
      await lib.requireChat(context.userId, chatId);
      const { storeChatAttachment } = await import("./files.server");
      return await storeChatAttachment({ chatId, messageId: data.messageId, uploadedBy: context.userId, clientKey: data.key, file: data.file });
    } catch {
      return { ok: false, code: "failed" };
    }
  });

export const supportChatAttachmentUrlFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true; url: string } | { ok: false }> => {
    try {
      const lib = await api();
      const chatId = await lib.chatAttachmentChat(data.id);
      if (!chatId) return { ok: false };
      await lib.requireChat(context.userId, chatId);
      const { chatAttachmentUrl } = await import("./files.server");
      const url = await chatAttachmentUrl(data.id);
      return url ? { ok: true, url } : { ok: false };
    } catch {
      return { ok: false };
    }
  });

/** An internal note on a support request. The database requires the notes permission and the right to open that request. */
export const addSupportNoteFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ requestId: id, key: id, body: z.string().trim().min(1).max(SUPPORT_BODY_MAX) }).parse(input))
  .handler(async ({ data, context }): Promise<SupResult<{ noteId: string }>> => {
    try {
      const noteId = await act(context.supabase.rpc("support_add_note", { _request: data.requestId, _key: data.key, _body: data.body }));
      if (typeof noteId !== "string") throw new Error("unavailable");
      return { ok: true, data: { noteId } };
    } catch (err) {
      return { ok: false, code: supCodeOf(err instanceof Error ? err.message : "") };
    }
  });
