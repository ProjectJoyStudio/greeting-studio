// Support operators, server side: the list with workload, one operator with the
// management history, and the short list for choosing whom to give a request to.
// Reads only; appointing, changing and assigning run as the signed-in staff member
// through the checked database functions.
import { availability } from "./admin.server";
import {
  SUP_PERMS, type SupOperator, type SupOperatorChoice, type SupOperatorDetail, type SupOperatorEvent, type SupOperatorsPage, type SupPerm,
} from "./operators-model";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function service(): Promise<any> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const operatorRow = (o: any): SupOperator => ({
  userId: o.user_id, employeeName: o.employee_name, displayName: o.display_name, jobTitle: o.job_title ?? null, active: o.active === true,
  permissions: (Array.isArray(o.permissions) ? o.permissions : []).filter((p: unknown): p is SupPerm => (SUP_PERMS as readonly unknown[]).includes(p)),
  products: Array.isArray(o.products) ? o.products.map(String) : [],
  maxActive: o.max_active === null || o.max_active === undefined ? null : Number(o.max_active), limit: Number(o.limit ?? 0),
  availability: availability(o.availability), connected: o.connected === true, lastSeenAt: o.last_seen_at ?? null,
  createdAt: o.created_at, deactivatedAt: o.deactivated_at ?? null, assigned: Number(o.assigned ?? 0), activeNow: Number(o.active_now ?? 0),
});

async function allOperators(): Promise<SupOperator[]> {
  const { data, error } = await (await service()).rpc("support_operators_overview");
  if (error || !Array.isArray(data)) {
    console.error("Customer support: operators could not be read.", error);
    throw new Error("unavailable");
  }
  return (data as unknown[]).map(operatorRow);
}

async function settings(): Promise<{ autoAssign: boolean; defaultMax: number }> {
  const { data, error } = await (await service()).from("support_settings").select("auto_assign, default_max_active").maybeSingle();
  if (error || !data) throw new Error("unavailable");
  return { autoAssign: data.auto_assign === true, defaultMax: Number(data.default_max_active) };
}

export async function listOperators(): Promise<SupOperatorsPage> {
  return { operators: await allOperators(), ...(await settings()) };
}

export async function loadOperator(userId: string): Promise<SupOperatorDetail> {
  const db = await service();
  const operator = (await allOperators()).find((o) => o.userId === userId) ?? null;
  const events = await db.from("support_operator_events").select("id, action, actor_id, details, created_at")
    .eq("operator_id", userId).order("created_at", { ascending: false }).limit(100);
  if (events.error) throw new Error("unavailable");
  return {
    operator, defaultMax: (await settings()).defaultMax,
    events: ((events.data ?? []) as Array<{ id: string; action: string; actor_id: string | null; details: Record<string, unknown> | null; created_at: string }>)
      .map((e): SupOperatorEvent => {
        const d = e.details ?? {};
        const list = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);
        return {
          id: e.id, action: e.action, actorId: e.actor_id, at: e.created_at,
          displayName: String(d["display_name"] ?? ""), jobTitle: d["job_title"] ? String(d["job_title"]) : null, active: d["active"] !== false,
          permissions: list(d["permissions"]), products: list(d["products"]),
          maxActive: typeof d["max_active"] === "number" ? d["max_active"] : null, released: Number(d["released"] ?? 0),
        };
      }),
  };
}

/** Active operators who may answer: the people a request can be transferred or assigned to. No names of employees, only display names. */
export async function operatorChoices(): Promise<SupOperatorChoice[]> {
  return (await allOperators())
    .filter((o) => o.active && o.permissions.includes("view_requests") && o.permissions.includes("answer_requests"))
    .map((o) => ({ userId: o.userId, displayName: o.displayName, jobTitle: o.jobTitle, availability: o.availability, connected: o.connected, assigned: o.assigned, limit: o.limit }));
}
