// Joint customer assistance, server side: reads for the operator's request page and for
// the administration. Reads use server rights only after the caller's own rights were
// checked (requireSupport). Nothing here writes to a session or to a customer's project.
// An operator sees the fields the customer's own open editor reported, only of their own
// session; the project's pictures are read in assist-media.server.ts, only while it runs.
import { SUP_PAGE_SIZE } from "./admin-model";
import { operatorNames } from "./admin.server";
import {
  cleanAssistState, isAssistProduct,
  type AssistAction, type AssistAdminPage, type AssistDetail, type AssistEvent, type AssistForRequest, type AssistSession, type AssistValue, type AssistWork,
} from "./assist-model";
import { deskCan, type SupDesk } from "./operators-model";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function service(): Promise<any> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}
const fail = (what: string, error: unknown): never => {
  console.error(`Joint assistance: ${what} could not be read.`, error);
  throw new Error("unavailable");
};

const SESSION = "id, request_id, customer_id, operator_id, operator_name, product, project_id, purpose, duration_minutes, status, end_reason, "
  + "requested_at, consent_at, started_at, expires_at, ended_at, customer_seen_at, editor_seen_at, project_state, support_requests(reference)";
const OPEN = ["pending", "active"];
const FRESH_MS = 60_000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const sessionRow = (s: any): AssistSession => ({
  id: s.id, requestId: s.request_id, reference: s.support_requests?.reference ?? null, customerId: s.customer_id, operatorId: s.operator_id,
  operatorName: s.operator_name, product: s.product, projectId: s.project_id, purpose: s.purpose, minutes: Number(s.duration_minutes),
  status: s.status, reason: s.end_reason ?? null, requestedAt: s.requested_at, consentAt: s.consent_at ?? null, startedAt: s.started_at ?? null,
  expiresAt: s.expires_at ?? null, endedAt: s.ended_at ?? null,
});
const value = (raw: unknown): AssistValue | null => (typeof raw === "string" || typeof raw === "number" || typeof raw === "boolean" ? raw : null);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const actionRow = (a: any): AssistAction => ({
  id: a.id, field: a.field, value: value(a.value) ?? "", base: value(a.base), status: a.status, operatorId: a.operator_id, at: a.created_at, resolvedAt: a.resolved_at ?? null,
});
const fresh = (iso: string | null | undefined): boolean => Boolean(iso) && Date.now() - new Date(iso as string).getTime() < FRESH_MS;

/** Ends sessions that may not continue (time, absence, withdrawn permission, switched off) before they are shown. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function sweep(db: any, ids: string[]): Promise<void> {
  for (const id of ids.slice(0, 100)) {
    const checked = await db.rpc("support_assist_check", { _session: id });
    if (checked.error) console.error("Joint assistance: a session could not be checked.", checked.error);
  }
}

export async function assistSettings(): Promise<{ enabled: boolean; minutes: number }> {
  const { data, error } = await (await service()).from("support_assist_settings").select("enabled, duration_minutes").maybeSingle();
  if (error || !data) fail("settings", error);
  return { enabled: data.enabled === true, minutes: Number(data.duration_minutes) };
}

async function actionsOf(sessionId: string, limit: number): Promise<AssistAction[]> {
  const { data, error } = await (await service()).from("support_assist_actions")
    .select("id, field, value, base, status, operator_id, created_at, resolved_at").eq("session_id", sessionId)
    .order("seq", { ascending: false }).limit(limit);
  if (error) fail("actions", error);
  return ((data ?? []) as unknown[]).map(actionRow);
}

/** What the request page shows about joint assistance. The caller may already open this request. */
export async function assistForRequest(viewer: string, desk: SupDesk, requestId: string): Promise<AssistForRequest> {
  const db = await service();
  const settings = await assistSettings();
  const request = await db.from("support_requests").select("section, project_id, generation_id, assigned_to, status").eq("id", requestId).maybeSingle();
  if (request.error || !request.data) fail("request", request.error);
  const r = request.data as { section: string | null; project_id: string | null; generation_id: string | null; assigned_to: string | null; status: string };
  const product = isAssistProduct(r.section) ? r.section : null;
  const openIds = await db.from("support_assist_sessions").select("id").eq("request_id", requestId).in("status", OPEN);
  if (openIds.error) fail("sessions", openIds.error);
  await sweep(db, ((openIds.data ?? []) as Array<{ id: string }>).map((s) => s.id));
  const listed = await db.from("support_assist_sessions").select(SESSION).eq("request_id", requestId).order("requested_at", { ascending: false }).limit(10);
  if (listed.error) fail("sessions", listed.error);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = (listed.data ?? []) as any[];
  const current = rows.find((s) => OPEN.includes(s.status));
  let open: AssistWork | null = null;
  if (current) {
    const mine = current.operator_id === viewer;
    open = {
      ...sessionRow(current), mine,
      customerPresent: current.status === "active" && fresh(current.customer_seen_at),
      editorOpen: current.status === "active" && fresh(current.editor_seen_at),
      // Only the operator of the session works with the reported fields.
      state: mine && current.status === "active" && fresh(current.editor_seen_at) ? cleanAssistState(current.product, current.project_state) : {},
      actions: mine ? await actionsOf(current.id, 20) : [],
    };
  }
  return {
    enabled: settings.enabled, minutes: settings.minutes,
    canRequest: deskCan(desk, "joint_assistance") && product !== null && r.status !== "closed" && (r.assigned_to === viewer || desk.admin),
    product,
    // A Live Card is edited by its animation, which the request records as the generation.
    suggestedProject: product === "live_card" ? r.generation_id ?? r.project_id : r.project_id,
    open, earlier: rows.filter((s) => !OPEN.includes(s.status)).map(sessionRow),
  };
}

/** May this staff member work in this session: its own operator only. */
export async function assistOperatorOf(sessionId: string): Promise<{ operatorId: string; requestId: string } | null> {
  const { data } = await (await service()).from("support_assist_sessions").select("operator_id, request_id").eq("id", sessionId).maybeSingle();
  return data ? { operatorId: data.operator_id, requestId: data.request_id } : null;
}

export async function assistAdminList(filter: "pending" | "active" | "done" | "all", page: number): Promise<AssistAdminPage> {
  const db = await service();
  const openIds = await db.from("support_assist_sessions").select("id").in("status", OPEN).limit(100);
  if (openIds.error) fail("sessions", openIds.error);
  await sweep(db, ((openIds.data ?? []) as Array<{ id: string }>).map((s) => s.id));
  let query = db.from("support_assist_sessions").select(SESSION, { count: "exact" });
  if (filter === "pending") query = query.eq("status", "pending");
  else if (filter === "active") query = query.eq("status", "active");
  else if (filter === "done") query = query.in("status", ["declined", "ended"]);
  const start = (page - 1) * SUP_PAGE_SIZE;
  const listed = await query.order("requested_at", { ascending: false }).order("id", { ascending: false }).range(start, start + SUP_PAGE_SIZE - 1);
  if (listed.error && listed.error.code !== "PGRST103") fail("sessions", listed.error);
  const count = async (status: string): Promise<number> => {
    const counted = await db.from("support_assist_sessions").select("id", { count: "exact", head: true }).eq("status", status);
    return counted.count ?? 0;
  };
  return {
    settings: await assistSettings(), counts: { pending: await count("pending"), active: await count("active") },
    rows: ((listed.data ?? []) as unknown[]).map(sessionRow), total: listed.count ?? 0, page, pageSize: SUP_PAGE_SIZE,
  };
}

export async function assistDetail(sessionId: string): Promise<AssistDetail | null> {
  const db = await service();
  await sweep(db, [sessionId]);
  const found = await db.from("support_assist_sessions").select(SESSION).eq("id", sessionId).maybeSingle();
  if (found.error) fail("session", found.error);
  if (!found.data) return null;
  const events = await db.from("support_assist_events").select("id, kind, actor_type, actor_id, detail, created_at")
    .eq("session_id", sessionId).order("id", { ascending: true }).limit(1000);
  if (events.error) fail("history", events.error);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = (events.data ?? []) as any[];
  const names = await operatorNames(rows.filter((e) => e.actor_type !== "customer").map((e) => e.actor_id));
  return {
    ...sessionRow(found.data),
    events: rows.map((e): AssistEvent => ({
      id: Number(e.id), kind: e.kind, actorType: e.actor_type, actorId: e.actor_id ?? null,
      actorName: e.actor_id && e.actor_type !== "customer" ? names.get(e.actor_id) ?? null : null,
      field: typeof e.detail?.field === "string" ? e.detail.field : null, reason: typeof e.detail?.reason === "string" ? e.detail.reason : null, at: e.created_at,
    })),
    actions: (await actionsOf(sessionId, 500)).reverse(),
  };
}
