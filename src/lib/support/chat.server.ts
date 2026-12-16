// Internal staff chat, server side. Reads only, with server rights, and only after the
// caller was proven to hold the internal chat permission and to take part in the
// conversation (requireChat). Messages, read marks and new conversations are written as
// the signed-in employee through the checked database functions.
import { availability, supportDesk } from "./admin.server";
import type { ChatDetail, ChatKind, ChatMessage, ChatPerson, ChatRequestRef, ChatSummary } from "./chat-model";
import { SUPPORT_MESSAGES_PAGE, type SupportAttachment } from "./model";
import { deskCan, type SupDesk } from "./operators-model";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function service(): Promise<any> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

/** The caller's rights, read fresh; refuses anyone without the internal chat permission or outside the conversation. */
export async function requireChat(userId: string, chatId?: string): Promise<SupDesk> {
  const desk = await supportDesk(userId);
  if (!deskCan(desk, "internal_chat")) throw new Error("forbidden");
  if (chatId) {
    const { data, error } = await (await service()).rpc("support_chat_member", { _user: userId, _chat: chatId });
    if (error || data !== true) throw new Error("forbidden");
  }
  return desk;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const person = (p: any): ChatPerson => ({
  userId: p.user_id, name: p.name ?? null, jobTitle: p.job_title ?? null, availability: availability(p.availability),
  connected: p.connected === true, reachable: p.reachable === true, admin: p.admin === true,
});
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const summary = (c: any): ChatSummary => ({
  id: c.id, kind: c.kind === "team" ? "team" : "direct", lastAt: c.last_at ?? null, unread: Number(c.unread ?? 0),
  other: c.other ? person(c.other) : null,
});

export async function listChats(viewer: string): Promise<ChatSummary[]> {
  const { data, error } = await (await service()).rpc("support_chat_list", { _viewer: viewer });
  if (error || !Array.isArray(data)) throw new Error("unavailable");
  return (data as unknown[]).map(summary);
}

/** Colleagues who can be written to, found by display name or job title (at most 50). */
export async function chatDirectory(viewer: string, q: string): Promise<ChatPerson[]> {
  const { data, error } = await (await service()).rpc("support_chat_directory", { _viewer: viewer, _q: q });
  if (error || !Array.isArray(data)) throw new Error("unavailable");
  return (data as unknown[]).map(person);
}

/** What the reader may know about the requests their messages point to — decided per reader, never by the sender's rights. */
async function requestRefs(viewer: string, desk: SupDesk, ids: string[]): Promise<Map<string, ChatRequestRef>> {
  const refs = new Map<string, ChatRequestRef>();
  if (!ids.length) return refs;
  const db = await service();
  const found = await db.from("support_requests").select("id, reference, subject, status, assigned_to").in("id", ids);
  if (found.error) throw new Error("unavailable");
  for (const r of (found.data ?? []) as Array<{ id: string; reference: string; subject: string; status: string; assigned_to: string | null }>) {
    const allowed = await db.rpc("support_can_open", { _user: viewer, _request: r.id });
    const canOpen = !allowed.error && allowed.data === true;
    const active = r.status !== "resolved" && r.status !== "closed";
    refs.set(r.id, {
      id: r.id, reference: r.reference, subject: canOpen ? r.subject : null, status: canOpen ? r.status : null, canOpen,
      canTransfer: canOpen && active && Boolean(r.assigned_to) && deskCan(desk, "transfer_requests") && (desk.seesAll || r.assigned_to === viewer),
    });
  }
  return refs;
}

async function messagesPage(viewer: string, desk: SupDesk, chatId: string, before: number | null): Promise<{ messages: ChatMessage[]; hasEarlier: boolean }> {
  const db = await service();
  let query = db.from("support_chat_messages").select("id, seq, author_id, author_name, body, kind, request_id, created_at, expired_at")
    .eq("chat_id", chatId).order("seq", { ascending: false }).limit(SUPPORT_MESSAGES_PAGE + 1);
  if (before !== null) query = query.lt("seq", before);
  const rows = await query;
  if (rows.error) throw new Error("unavailable");
  const all = (rows.data ?? []) as Array<{
    id: string; seq: number; author_id: string; author_name: string | null; body: string; kind: string; request_id: string | null; created_at: string; expired_at: string | null;
  }>;
  const page = all.slice(0, SUPPORT_MESSAGES_PAGE).reverse();
  const files = new Map<string, SupportAttachment[]>();
  if (page.length) {
    const found = await db.from("support_chat_attachments").select("id, message_id, file_name, content_type, size_bytes")
      .in("message_id", page.map((m) => m.id)).eq("status", "stored").order("created_at");
    if (found.error) throw new Error("unavailable");
    for (const f of (found.data ?? []) as Array<{ id: string; message_id: string; file_name: string; content_type: string; size_bytes: number }>) {
      const list = files.get(f.message_id) ?? [];
      list.push({ id: f.id, name: f.file_name, type: f.content_type, size: Number(f.size_bytes) });
      files.set(f.message_id, list);
    }
  }
  const refs = await requestRefs(viewer, desk, [...new Set(page.map((m) => m.request_id).filter((id): id is string => Boolean(id)))]);
  const { translateChat } = await import("./translation.server");
  const translated = await translateChat(viewer, chatId, page.map((m) => ({ id: m.id, authorId: m.author_id, body: m.body })));
  return {
    hasEarlier: all.length > SUPPORT_MESSAGES_PAGE,
    messages: page.map((m) => ({
      id: m.id, seq: Number(m.seq), mine: m.author_id === viewer, authorName: m.author_name, body: m.body,
      kind: (m.kind === "request" || m.kind === "assist" ? m.kind : "text") as ChatKind, createdAt: m.created_at,
      attachments: files.get(m.id) ?? [], request: m.request_id ? refs.get(m.request_id) ?? null : null,
      ...(translated.has(m.id) ? { translation: translated.get(m.id)! } : {}),
      ...(m.expired_at ? { expired: true } : {}),
    })),
  };
}

export async function loadChat(viewer: string, desk: SupDesk, chatId: string): Promise<ChatDetail | null> {
  const chat = (await listChats(viewer)).find((c) => c.id === chatId);
  if (!chat) return null;
  return { chat, ...(await messagesPage(viewer, desk, chatId, null)) };
}

export const earlierChatMessages = (viewer: string, desk: SupDesk, chatId: string, before: number) => messagesPage(viewer, desk, chatId, before);

/** The conversation of a message, only for its own author: the one person who may add files to it. */
export async function chatMessageChat(messageId: string, authorId: string): Promise<string | null> {
  const { data } = await (await service()).from("support_chat_messages").select("chat_id, author_id").eq("id", messageId).maybeSingle();
  return data && data.author_id === authorId ? data.chat_id : null;
}

/** The conversation a stored file belongs to, for checking that the reader takes part in it. */
export async function chatAttachmentChat(attachmentId: string): Promise<string | null> {
  const { data } = await (await service()).from("support_chat_attachments").select("chat_id").eq("id", attachmentId).eq("status", "stored").maybeSingle();
  return data?.chat_id ?? null;
}

/** The request behind a typed reference. Whether the sender may share it is checked by the database when the message is written. */
export async function requestIdByReference(reference: string): Promise<string | null> {
  const { data } = await (await service()).from("support_requests").select("id").eq("reference", reference).maybeSingle();
  return data?.id ?? null;
}

/** The team chat's ID. */
export async function teamChatId(): Promise<string | null> {
  const { data } = await (await service()).from("support_chats").select("id").eq("kind", "team").maybeSingle();
  return data?.id ?? null;
}
