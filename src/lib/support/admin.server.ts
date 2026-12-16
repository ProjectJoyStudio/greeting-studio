// Customer support administration, server side. The caller's rights are checked first
// (requireSupport: administrators and operators with individual permissions); reads then
// use server rights because the conversation tables are closed to other people's
// browsers. Writes are not here: they run as the staff member through the checked
// database functions.
import {
  parseSupportQuery, supStatus, SUP_PAGE_SIZE, SUP_UUID,
  type SupCustomer, type SupCustomerRow, type SupFilter, type SupHistoryRow, type SupOverview, type SupPage, type SupProject,
  type SupNote, type SupRequestDetail, type SupRequestRow,
} from "./admin-model";
import { aiReasonOf, aiStateOf } from "./ai-model";
import type { SupportMessage } from "./model";
import {
  NO_DESK, deskCan, deskTakes, supPriority, SUP_AVAILABILITY, SUP_PERMS,
  type SupAssignment, type SupAvailability, type SupDesk, type SupPerm, type SupQueue, type SupRequestRights, type SupTransferRow,
} from "./operators-model";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function service(): Promise<any> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

const perms = (value: unknown): SupPerm[] =>
  (Array.isArray(value) ? value : []).filter((p): p is SupPerm => (SUP_PERMS as readonly unknown[]).includes(p));
export const availability = (value: unknown): SupAvailability =>
  (SUP_AVAILABILITY as readonly unknown[]).includes(value) ? (value as SupAvailability) : "offline";

/**
 * The caller's rights, own operator record and counters, read fresh from the database
 * on every call, so a withdrawn permission stops working at once. `present` also
 * records that the operator's workspace is open (the presence heartbeat).
 * Unreadable rights are no rights.
 */
export async function supportDesk(userId: string, present = false): Promise<SupDesk> {
  try {
    const { data, error } = await (await service()).rpc("support_desk_state", { _user: userId, _present: present });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const d = data as any;
    if (error || !d) throw error ?? new Error("empty");
    if (d.staff !== true) return { ...NO_DESK, admin: d.admin === true, superAdmin: d.super === true };
    const o = d.operator;
    const c = d.counts ?? {};
    const desk: SupDesk = {
      staff: true, admin: d.admin === true, superAdmin: d.super === true, seesAll: d.sees_all === true, permissions: perms(d.permissions),
      operator: o ? {
        active: o.active === true, displayName: String(o.display_name ?? ""), jobTitle: o.job_title ?? null, availability: availability(o.availability),
        connected: o.connected === true, load: Number(o.load ?? 0), limit: Number(o.limit ?? 0),
      } : null,
      autoAssign: d.auto_assign === true, defaultMax: Number(d.default_max ?? 5),
      language: await (await import("./translation.server")).staffLanguage(userId),
      counts: {
        fresh: Number(c.fresh ?? 0), mine: Number(c.mine ?? 0), waiting: Number(c.waiting ?? 0), done: Number(c.done ?? 0),
        transferred: Number(c.transferred ?? 0), unread: Number(c.unread ?? 0), chat: 0, ai: Number(c.ai ?? 0),
      },
    };
    if (desk.permissions.includes("internal_chat")) {
      const unread = await (await service()).rpc("support_chat_unread", { _viewer: userId });
      if (!unread.error) desk.counts.chat = Number(unread.data ?? 0);
    }
    return desk;
  } catch (err) {
    console.error("Customer support rights could not be read; nothing is allowed.", err);
    return NO_DESK;
  }
}

/**
 * all = every request (administrators, operators managing assignments); history = the customer
 * list; customer = one customer's support page (own customers, or every customer with the
 * separate permission); chat = the internal staff chat; admin = Admin or Super Admin (settings);
 * stats = statistics, monitoring, performance, satisfaction and alerts (the individual permission).
 */
export type SupportNeed = "staff" | "all" | "history" | "super" | "admin" | "chat" | "stats" | { open: string } | { customer: string };

export async function requireSupport(userId: string, need: SupportNeed): Promise<SupDesk> {
  const desk = await supportDesk(userId);
  let ok = false;
  if (need === "super") ok = desk.superAdmin;
  else if (!desk.staff) ok = false;
  else if (need === "admin") ok = desk.admin;
  else if (need === "staff") ok = true;
  else if (need === "all") ok = desk.seesAll;
  else if (need === "history") ok = desk.seesAll || deskCan(desk, "view_customer_history") || deskCan(desk, "view_all_customers");
  else if (need === "chat") ok = deskCan(desk, "internal_chat");
  else if (need === "stats") ok = deskCan(desk, "view_statistics");
  else if ("customer" in need) ok = await customerPermitted(userId, need.customer);
  else {
    const { data, error } = await (await service()).rpc("support_can_open", { _user: userId, _request: need.open });
    ok = !error && data === true;
  }
  if (!ok) throw new Error("forbidden");
  return desk;
}

/** May this staff member see this customer's support history: a customer of their own active requests, or the broader permission. */
export async function customerPermitted(viewer: string, customer: string): Promise<boolean> {
  const { data, error } = await (await service()).rpc("support_customer_permitted", { _user: viewer, _customer: customer });
  return !error && data === true;
}

const fail = (what: string, error: unknown): never => {
  console.error(`Customer support administration: ${what} could not be read.`, error);
  throw new Error("unavailable");
};

const REQUEST = "id, reference, user_id, subject, status, language, section, page_path, project_id, order_id, generation_id, error_reference, "
  + "message_count, customer_message_count, last_message_at, last_author_type, last_message_preview, created_at, first_response_at, closed_at, closed_by_type, "
  + "assigned_to, priority, ai_state, ai_handover_reason, retention_hold, content_expired_at, support_request_reads(seen_count)";
/** Limits the embedded read marks to the viewer's own, so "unread" is individual. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const seenBy = (query: any, viewer: string) => query.eq("support_request_reads.user_id", viewer);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const requestRow = (r: any): SupRequestRow => ({
  id: r.id, reference: r.reference, userId: r.user_id, subject: r.subject, status: supStatus(r.status), language: r.language,
  section: r.section, page: r.page_path, projectId: r.project_id, orderId: r.order_id, generationId: r.generation_id, errorReference: r.error_reference,
  messageCount: r.message_count,
  staffUnread: Math.max(0, Number(r.customer_message_count ?? 0) - Number(r.support_request_reads?.[0]?.seen_count ?? 0)), lastMessageAt: r.last_message_at, lastAuthor: r.last_author_type,
  preview: r.last_message_preview ?? "", createdAt: r.created_at, firstResponseAt: r.first_response_at, closedAt: r.closed_at, closedBy: r.closed_by_type,
  assignedTo: r.assigned_to ?? null, assigneeName: null, priority: supPriority(r.priority),
  aiState: aiStateOf(r.ai_state), aiReason: r.ai_state === "handed_over" ? aiReasonOf(r.ai_handover_reason) : null,
  held: r.retention_hold === true, contentExpired: Boolean(r.content_expired_at),
});

/** Display names of operators; an account that is not an operator has none. */
export async function operatorNames(ids: Array<string | null | undefined>): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  const names = new Map<string, string>();
  if (!wanted.length) return names;
  const { data } = await (await service()).from("support_operators").select("user_id, display_name").in("user_id", wanted);
  for (const row of (data ?? []) as Array<{ user_id: string; display_name: string }>) names.set(row.user_id, row.display_name);
  return names;
}
async function named(page: SupPage<SupRequestRow>): Promise<SupPage<SupRequestRow>> {
  const names = await operatorNames(page.rows.map((r) => r.assignedTo));
  return { ...page, rows: page.rows.map((r) => ({ ...r, assigneeName: r.assignedTo ? names.get(r.assignedTo) ?? null : null })) };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function paged<T>(what: string, query: any, page: number, map: (row: any) => T): Promise<SupPage<T>> {
  const start = (page - 1) * SUP_PAGE_SIZE;
  const { data, error, count } = await query.range(start, start + SUP_PAGE_SIZE - 1);
  if (error && error.code !== "PGRST103") fail(what, error);
  return { rows: ((data ?? []) as unknown[]).map(map), total: count ?? 0, page, pageSize: SUP_PAGE_SIZE };
}
const empty = <T>(page: number): SupPage<T> => ({ rows: [], total: 0, page, pageSize: SUP_PAGE_SIZE });

const ACTIVE = ["open", "in_progress", "waiting_customer"];

export async function supportOverview(viewer: string): Promise<SupOverview> {
  const { data, error } = await (await service()).rpc("support_staff_overview", { _viewer: viewer });
  if (error || !data) fail("overview", error);
  return data as SupOverview;
}

export async function listSupportRequests(viewer: string, filter: SupFilter, q: string | undefined, page: number, userId?: string): Promise<SupPage<SupRequestRow>> {
  const search = parseSupportQuery(q);
  if (search.unusable) return empty(page);
  let query = seenBy((await service()).from("support_requests").select(REQUEST, { count: "exact" }), viewer);
  if (filter === "new") query = query.eq("status", "open").is("first_response_at", null);
  else if (filter === "active") query = query.in("status", ["open", "in_progress"]);
  else if (filter === "waiting") query = query.eq("status", "waiting_customer");
  else if (filter === "done") query = query.in("status", ["resolved", "closed"]);
  // The same definitions as the statistics counters that link here (support_now_counts).
  else if (filter === "unanswered" || filter === "overdue") {
    query = query.in("status", ["open", "in_progress"]).eq("last_author_type", "customer");
    if (filter === "overdue") {
      const set = await (await service()).from("support_monitor_settings").select("overdue_minutes").maybeSingle();
      query = query.lt("last_message_at", new Date(Date.now() - Number(set.data?.overdue_minutes ?? 60) * 60_000).toISOString());
    }
  } else if (filter === "processing") query = query.in("status", ["open", "in_progress"]).not("assigned_to", "is", null);
  else if (filter === "unassigned") query = query.in("status", ACTIVE).is("assigned_to", null).or("ai_state.neq.active,last_author_type.neq.assistant");
  else if (filter === "ai_resolved") query = query.in("status", ["resolved", "closed"]).eq("ai_state", "active");
  else if (filter === "ai_escalated") query = query.eq("ai_state", "handed_over");
  if (userId) query = query.eq("user_id", userId);
  if (search.user) query = query.eq("user_id", search.user);
  if (search.reference) query = query.eq("reference", search.reference);
  return named(await paged("requests", query.order("last_message_at", { ascending: false }).order("id", { ascending: false }), page, requestRow));
}

/** One page of the operator workspace: free requests of the caller's products, or the caller's own. */
export async function listDeskRequests(viewer: string, desk: SupDesk, queue: Exclude<SupQueue, "transferred">, page: number): Promise<SupPage<SupRequestRow>> {
  const db = await service();
  let query = seenBy(db.from("support_requests").select(REQUEST, { count: "exact" }), viewer);
  if (queue === "new") {
    // A request the AI assistant answered and that waits for the customer is not offered to operators.
    query = query.is("assigned_to", null).in("status", ACTIVE).or("ai_state.neq.active,last_author_type.neq.assistant");
    if (!desk.seesAll) {
      const scope = await db.rpc("support_products", { _user: viewer });
      if (scope.error) fail("products", scope.error);
      const products = ((scope.data ?? null) as string[] | null)?.filter((p) => /^[a-z_]{1,40}$/.test(p));
      if (products) query = query.or(products.length ? `section.is.null,section.in.(${products.join(",")})` : "section.is.null");
    }
    // Urgent first is decided by the reader; the list itself is oldest first so nobody waits unseen.
    return named(await paged("requests", query.order("created_at", { ascending: true }).order("id", { ascending: true }), page, requestRow));
  }
  query = query.eq("assigned_to", viewer);
  if (queue === "mine") query = query.in("status", ["open", "in_progress"]);
  else if (queue === "waiting") query = query.eq("status", "waiting_customer");
  else query = query.in("status", ["resolved", "closed"]);
  return named(await paged("requests", query.order("last_message_at", { ascending: false }).order("id", { ascending: false }), page, requestRow));
}

/** Requests the caller handed over or received by transfer, newest first. */
export async function listDeskTransfers(viewer: string, desk: SupDesk, page: number): Promise<SupPage<SupTransferRow>> {
  const query = (await service()).from("support_assignments")
    .select("id, request_id, from_operator, to_operator, created_at, support_requests!inner(reference, subject, status, assigned_to)", { count: "exact" })
    .eq("kind", "transfer").or(`from_operator.eq.${viewer},to_operator.eq.${viewer}`)
    .order("created_at", { ascending: false }).order("id", { ascending: false });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const result = await paged<any>("transfers", query, page, (row) => row);
  const names = await operatorNames(result.rows.flatMap((a) => [a.from_operator, a.to_operator]));
  const reads = deskCan(desk, "view_all_customers");
  return {
    ...result,
    rows: result.rows.map((a): SupTransferRow => {
      const incoming = a.to_operator === viewer;
      const other = incoming ? a.from_operator : a.to_operator;
      return {
        id: a.id, requestId: a.request_id, reference: a.support_requests?.reference ?? null, subject: a.support_requests?.subject ?? null,
        status: a.support_requests?.status ?? null, incoming, otherName: other ? names.get(other) ?? null : null, at: a.created_at,
        canOpen: desk.seesAll || reads || a.support_requests?.assigned_to === viewer,
      };
    }),
  };
}

async function requestAssignments(requestId: string): Promise<SupAssignment[]> {
  const { data, error } = await (await service()).from("support_assignments")
    .select("id, kind, from_operator, to_operator, detail, actor_id, created_at").eq("request_id", requestId)
    .order("created_at", { ascending: false }).limit(100);
  if (error) fail("assignment history", error);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = (data ?? []) as any[];
  const names = await operatorNames(rows.flatMap((a) => [a.from_operator, a.to_operator, a.actor_id]));
  return rows.map((a) => ({
    id: a.id, kind: a.kind, from: a.from_operator, to: a.to_operator, detail: a.detail, actorId: a.actor_id, at: a.created_at,
    fromName: a.from_operator ? names.get(a.from_operator) ?? null : null,
    toName: a.to_operator ? names.get(a.to_operator) ?? null : null,
    actorName: a.actor_id ? names.get(a.actor_id) ?? null : null,
  }));
}

/** What the viewer may do with this request. Only for showing controls: the database checks each action. */
function requestRights(viewer: string, desk: SupDesk, r: SupRequestRow, customer: boolean): SupRequestRights {
  const handles = desk.seesAll || r.assignedTo === viewer;
  const free = !r.assignedTo;
  const done = r.status === "resolved" || r.status === "closed";
  return {
    answer: deskCan(desk, "answer_requests") && (handles || (free && deskTakes(desk))),
    accept: free && !done && deskTakes(desk),
    status: deskCan(desk, "change_priority_status") && handles,
    close: deskCan(desk, "close_reopen") && handles,
    priority: deskCan(desk, "change_priority_status") && handles,
    transfer: deskCan(desk, "transfer_requests") && !free && handles && !done,
    assign: desk.seesAll,
    customer,
    notes: deskCan(desk, "internal_notes"),
    chat: deskCan(desk, "internal_chat"),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const historyRow = (h: any): SupHistoryRow => ({
  id: h.id, requestId: h.request_id, reference: h.support_requests?.reference ?? null, userId: h.support_requests?.user_id ?? null,
  from: h.from_status, to: h.to_status, actorType: h.actor_type, actorId: h.actor_id, at: h.created_at,
});
const HISTORY = "id, request_id, from_status, to_status, actor_type, actor_id, created_at, support_requests!inner(reference, user_id)";

export async function loadSupportRequest(viewer: string, desk: SupDesk, id: string): Promise<SupRequestDetail | null> {
  const db = await service();
  const found = await seenBy(db.from("support_requests").select(REQUEST), viewer).eq("id", id).maybeSingle();
  if (found.error) fail("request", found.error);
  if (!found.data) return null;
  const { supportMessagesPage } = await import("./messages.server");
  const page = await supportMessagesPage(db, id, null, { staff: true });
  if (!page) return fail("messages", null);
  const history = await db.from("support_status_history").select(HISTORY).eq("request_id", id).order("created_at", { ascending: false }).limit(50);
  if (history.error) fail("status history", history.error);
  const row = (await named({ rows: [requestRow(found.data)], total: 1, page: 1, pageSize: 1 })).rows[0]!;
  let notes: SupNote[] | null = null;
  if (deskCan(desk, "internal_notes")) {
    const listed = await db.from("support_notes").select("id, author_id, author_name, body, created_at").eq("request_id", id)
      .order("created_at", { ascending: false }).limit(100);
    if (listed.error) fail("notes", listed.error);
    notes = ((listed.data ?? []) as Array<{ id: string; author_id: string; author_name: string | null; body: string; created_at: string }>)
      .map((n) => ({ id: n.id, authorId: n.author_id, authorName: n.author_name, body: n.body, at: n.created_at }));
  }
  const translate = await import("./translation.server");
  if (notes) notes = await translate.translateNotes(viewer, id, notes);
  return {
    ...row, ...page, messages: await translate.translateRequestMessages({ staff: viewer }, id, page.messages), history: ((history.data ?? []) as unknown[]).map(historyRow), notes,
    assignments: await requestAssignments(id), rights: requestRights(viewer, desk, row, await customerPermitted(viewer, row.userId)), viewerId: viewer,
  };
}

export async function earlierSupportMessages(viewer: string, id: string, before: number): Promise<{ messages: SupportMessage[]; hasEarlier: boolean }> {
  const { supportMessagesPage } = await import("./messages.server");
  const page = await supportMessagesPage(await service(), id, before, { staff: true });
  if (!page) return fail("messages", null);
  const { translateRequestMessages } = await import("./translation.server");
  return { ...page, messages: await translateRequestMessages({ staff: viewer }, id, page.messages) };
}

/** The customer a request belongs to, for storing a staff attachment in that customer's folder. Only the author of the reply may add files to it. */
export async function supportMessageTarget(messageId: string, authorId: string): Promise<{ requestId: string; ownerId: string; status: string } | null> {
  const db = await service();
  const message = await db.from("support_messages").select("id, request_id, author_type, author_id").eq("id", messageId).maybeSingle();
  if (!message.data || message.data.author_type !== "operator" || message.data.author_id !== authorId) return null;
  const request = await db.from("support_requests").select("id, user_id, status").eq("id", message.data.request_id).maybeSingle();
  return request.data ? { requestId: request.data.id, ownerId: request.data.user_id, status: request.data.status } : null;
}

/** The request a stored file belongs to, for checking that the viewer may open that request. */
export async function supportAttachmentRequest(attachmentId: string): Promise<string | null> {
  const { data } = await (await service()).from("support_attachments").select("request_id").eq("id", attachmentId).eq("status", "stored").maybeSingle();
  return data?.request_id ?? null;
}

export async function listSupportCustomers(viewer: string, q: string | undefined, page: number): Promise<SupPage<SupCustomerRow>> {
  const search = parseSupportQuery(q);
  if (search.unusable) return empty(page);
  const { data, error } = await (await service()).rpc("support_staff_customers_scoped", {
    _viewer: viewer, _user: search.user, _reference: search.reference, _limit: SUP_PAGE_SIZE, _offset: (page - 1) * SUP_PAGE_SIZE,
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

export async function loadSupportCustomer(viewer: string, desk: SupDesk, userId: string, page: number): Promise<SupCustomer> {
  const db = await service();
  const requests = await listSupportRequests(viewer, "all", undefined, page, userId);
  const profile = await db.from("profiles").select("display_name, preferred_language, account_status, created_at").eq("id", userId).maybeSingle();
  return {
    userId,
    profile: profile.data
      ? { displayName: profile.data.display_name ?? null, language: profile.data.preferred_language ?? null, accountStatus: profile.data.account_status ?? null, registeredAt: profile.data.created_at ?? null }
      : null,
    requests,
    projects: deskCan(desk, "view_customer_projects") ? await relatedProjects(userId, requests.rows) : null,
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
