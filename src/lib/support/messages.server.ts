// Server-only: one page of a support conversation with the files of its messages.
// Used with the customer's own client (own-rows rules apply) and, after the staff
// check, with server rights. Internal staff notes are never part of a page.
import { SUPPORT_MESSAGES_PAGE, type SupportAttachment, type SupportAuthor, type SupportMessage } from "./model";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from: (table: any) => any };

export async function supportMessagesPage(
  db: Db, requestId: string, before: number | null, options: { staff?: boolean } = {},
): Promise<{ messages: SupportMessage[]; hasEarlier: boolean } | null> {
  let query = db.from("support_messages").select(options.staff ? "id, seq, author_type, author_id, author_name, body, created_at, expired_at" : "id, seq, author_type, author_name, body, created_at, expired_at")
    .eq("request_id", requestId).eq("internal", false).order("seq", { ascending: false }).limit(SUPPORT_MESSAGES_PAGE + 1);
  if (before !== null) query = query.lt("seq", before);
  const rows = await query;
  if (rows.error) return null;
  const all = (rows.data ?? []) as Array<{ id: string; seq: number; author_type: string; author_id?: string | null; author_name?: string | null; body: string; created_at: string; expired_at?: string | null }>;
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
      ...(m.author_name ? { authorName: m.author_name } : {}),
      ...(m.expired_at ? { expired: true } : {}),
      ...(options.staff ? { authorId: m.author_id ?? null } : {}),
    })),
  };
}
