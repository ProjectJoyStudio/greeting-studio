// Customer support administration, server side. The caller's rights are checked first
// (support_staff: Admin and Super Admin); reads then use server rights because the
// conversation tables are closed to other people's browsers. Writes are not here:
// they run as the administrator through the checked database functions.
import {
  parseSupportQuery, supStatus, SUP_PAGE_SIZE, SUP_UUID,
  type SupCustomer, type SupCustomerRow, type SupFilter, type SupHistoryRow, type SupOverview, type SupPage, type SupProject,
  type SupRequestDetail, type SupRequestRow, type SupportAdminRights,
} from "./admin-model";
import type { SupportMessage } from "./model";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function service(): Promise<any> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

/** Unreadable rights are no rights. */
export async function supportAdminRights(userId: string): Promise<SupportAdminRights> {
  try {
    const { data, error } = await (await service()).rpc("support_staff", { _user: userId });
    return { allowed: !error && data === true };
  } catch (err) {
    console.error("Customer support rights could not be read; nothing is allowed.", err);
    return { allowed: false };
  }
}
export async function requireSupportStaff(userId: string): Promise<void> {
  if (!(await supportAdminRights(userId)).allowed) throw new Error("forbidden");
}

const fail = (what: string, error: unknown): never => {
  console.error(`Customer support administration: ${what} could not be read.`, error);
  throw new Error("unavailable");
};

const REQUEST = "id, reference, user_id, subject, status, language, section, page_path, project_id, order_id, generation_id, error_reference, "
  + "message_count, staff_unread_count, last_message_at, last_author_type, last_message_preview, created_at, first_response_at, closed_at, closed_by_type";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const requestRow = (r: any): SupRequestRow => ({
  id: r.id, reference: r.reference, userId: r.user_id, subject: r.subject, status: supStatus(r.status), language: r.language,
  section: r.section, page: r.page_path, projectId: r.project_id, orderId: r.order_id, generationId: r.generation_id, errorReference: r.error_reference,
  messageCount: r.message_count, staffUnread: r.staff_unread_count, lastMessageAt: r.last_message_at, lastAuthor: r.last_author_type,
  preview: r.last_message_preview ?? "", createdAt: r.created_at, firstResponseAt: r.first_response_at, closedAt: r.closed_at, closedBy: r.closed_by_type,
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function paged<T>(what: string, query: any, page: number, map: (row: any) => T): Promise<SupPage<T>> {
  const start = (page - 1) * SUP_PAGE_SIZE;
  const { data, error, count } = await query.range(start, start + SUP_PAGE_SIZE - 1);
  if (error && error.code !== "PGRST103") fail(what, error);
  return { rows: ((data ?? []) as unknown[]).map(map), total: count ?? 0, page, pageSize: SUP_PAGE_SIZE };
}
const empty = <T>(page: number): SupPage<T> => ({ rows: [], total: 0, page, pageSize: SUP_PAGE_SIZE });

export async function supportOverview(): Promise<SupOverview> {
  const { data, error } = await (await service()).rpc("support_admin_overview");
  if (error || !data) fail("overview", error);
  return data as SupOverview;
}

export async function listSupportRequests(filter: SupFilter, q: string | undefined, page: number, userId?: string): Promise<SupPage<SupRequestRow>> {
  const search = parseSupportQuery(q);
  if (search.unusable) return empty(page);
  let query = (await service()).from("support_requests").select(REQUEST, { count: "exact" });
  if (filter === "new") query = query.eq("status", "open").is("first_response_at", null);
  else if (filter === "active") query = query.in("status", ["open", "in_progress"]);
  else if (filter === "waiting") query = query.eq("status", "waiting_customer");
  else if (filter === "done") query = query.in("status", ["resolved", "closed"]);
  if (userId) query = query.eq("user_id", userId);
  if (search.user) query = query.eq("user_id", search.user);
  if (search.reference) query = query.eq("reference", search.reference);
  return paged("requests", query.order("last_message_at", { ascending: false }).order("id", { ascending: false }), page, requestRow);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const historyRow = (h: any): SupHistoryRow => ({
  id: h.id, requestId: h.request_id, reference: h.support_requests?.reference ?? null, userId: h.support_requests?.user_id ?? null,
  from: h.from_status, to: h.to_status, actorType: h.actor_type, actorId: h.actor_id, at: h.created_at,
});
const HISTORY = "id, request_id, from_status, to_status, actor_type, actor_id, created_at, support_requests!inner(reference, user_id)";

export async function loadSupportRequest(id: string): Promise<SupRequestDetail | null> {
  const db = await service();
  const found = await db.from("support_requests").select(REQUEST).eq("id", id).maybeSingle();
  if (found.error) fail("request", found.error);
  if (!found.data) return null;
  const { supportMessagesPage } = await import("./messages.server");
  const page = await supportMessagesPage(db, id, null, { staff: true });
  if (!page) return fail("messages", null);
  const history = await db.from("support_status_history").select(HISTORY).eq("request_id", id).order("created_at", { ascending: false }).limit(50);
  if (history.error) fail("status history", history.error);
  return { ...requestRow(found.data), ...page, history: ((history.data ?? []) as unknown[]).map(historyRow) };
}

export async function earlierSupportMessages(id: string, before: number): Promise<{ messages: SupportMessage[]; hasEarlier: boolean }> {
  const { supportMessagesPage } = await import("./messages.server");
  const page = await supportMessagesPage(await service(), id, before, { staff: true });
  return page ?? fail("messages", null);
}

/** The customer a request belongs to, for storing a staff attachment in that customer's folder. */
export async function supportMessageTarget(messageId: string): Promise<{ requestId: string; ownerId: string; status: string } | null> {
  const db = await service();
  const message = await db.from("support_messages").select("id, request_id, author_type").eq("id", messageId).maybeSingle();
  if (!message.data || message.data.author_type !== "operator") return null;
  const request = await db.from("support_requests").select("id, user_id, status").eq("id", message.data.request_id).maybeSingle();
  return request.data ? { requestId: request.data.id, ownerId: request.data.user_id, status: request.data.status } : null;
}

export async function listSupportCustomers(q: string | undefined, page: number): Promise<SupPage<SupCustomerRow>> {
  const search = parseSupportQuery(q);
  if (search.unusable) return empty(page);
  const { data, error } = await (await service()).rpc("support_admin_customers", {
    _user: search.user, _reference: search.reference, _limit: SUP_PAGE_SIZE, _offset: (page - 1) * SUP_PAGE_SIZE,
  });
  if (error || !data) fail("customers", error);
  const result = data as { total: number; rows: Array<{ user_id: string; requests: number; active: number; unread: number; last_at: string; language: string | null }> };
  return {
    total: Number(result.total), page, pageSize: SUP_PAGE_SIZE,
    rows: result.rows.map((r) => ({ userId: r.user_id, requests: Number(r.requests), active: Number(r.active), unread: Number(r.unread), lastAt: r.last_at, language: r.language })),
  };
}

/** Where a recorded project identifier can be looked up; always limited to the same customer. */
const PROJECT_TABLES: Record<string, { table: string; deleted: boolean }> = {
  create_card: { table: "user_greeting_cards", deleted: true },
  live_card: { table: "live_greeting_cards", deleted: true },
  video_greeting: { table: "pvg_projects", deleted: true },
  memory_book: { table: "memory_book_projects", deleted: false },
};

async function relatedProjects(userId: string, requests: SupRequestRow[]): Promise<SupProject[]> {
  const db = await service();
  const seen = new Set<string>();
  const out: SupProject[] = [];
  for (const request of requests) {
    const source = request.section ? PROJECT_TABLES[request.section] : undefined;
    const id = request.projectId;
    if (!source || !id || !SUP_UUID.test(id) || seen.has(id) || out.length >= 20) continue;
    seen.add(id);
    const row = await db.from(source.table).select(source.deleted ? "id, status, created_at, deleted_at" : "id, status, created_at")
      .eq("id", id).eq("user_id", userId).maybeSingle();
    out.push(row.data
      ? { id, section: request.section!, status: row.data.status ?? null, createdAt: row.data.created_at ?? null, deleted: Boolean(row.data.deleted_at), found: true }
      : { id, section: request.section!, status: null, createdAt: null, deleted: false, found: false });
  }
  return out;
}

export async function loadSupportCustomer(userId: string, page: number): Promise<SupCustomer> {
  const db = await service();
  const requests = await listSupportRequests("all", undefined, page, userId);
  const profile = await db.from("profiles").select("display_name, preferred_language, account_status, created_at").eq("id", userId).maybeSingle();
  return {
    userId,
    profile: profile.data
      ? { displayName: profile.data.display_name ?? null, language: profile.data.preferred_language ?? null, accountStatus: profile.data.account_status ?? null, registeredAt: profile.data.created_at ?? null }
      : null,
    requests,
    projects: await relatedProjects(userId, requests.rows),
  };
}

export async function listSupportHistory(q: string | undefined, page: number): Promise<SupPage<SupHistoryRow>> {
  const search = parseSupportQuery(q);
  if (search.unusable) return empty(page);
  let query = (await service()).from("support_status_history").select(HISTORY, { count: "exact" });
  if (search.user) query = query.eq("support_requests.user_id", search.user);
  if (search.reference) query = query.eq("support_requests.reference", search.reference);
  return paged("history", query.order("created_at", { ascending: false }).order("id", { ascending: false }), page, historyRow);
}
