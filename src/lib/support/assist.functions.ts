// Joint customer assistance server functions (order 25). The operator always acts under
// their own signed-in account; there is no impersonation. Every write runs as the caller
// through a checked database function, which verifies the session, the permission, the
// project's owner, the permitted field, the customer's presence and the time limit again.
// No function here reads or writes a customer's project.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supCodeOf, type SupResult } from "./admin-model";
import {
  ASSIST_JSON_MAX, ASSIST_MINUTES_MAX, ASSIST_MINUTES_MIN, ASSIST_PRODUCTS, NO_ASSIST_PROJECT, ASSIST_PURPOSE_MAX, assistValueOk, cleanAssistState,
  type AssistBeat, type AssistPending, type AssistProjectInfo, type AssistValue,
} from "./assist-model";

const id = z.string().uuid();
const amount = z.union([z.string().max(ASSIST_JSON_MAX), z.number().finite(), z.boolean()]);

async function guarded<T>(run: () => Promise<T>): Promise<SupResult<T>> {
  try { return { ok: true, data: await run() }; } catch (err) { return { ok: false, code: supCodeOf(err instanceof Error ? err.message : "") }; }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function act(call: PromiseLike<{ data: any; error: { message: string } | null }>): Promise<any> {
  const result = await call;
  if (result.error) throw new Error(result.error.message);
  return result.data;
}

// ---- Customer ----

export const decideAssistFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id, accept: z.boolean() }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: boolean; status: string | null }> => {
    const result = await context.supabase.rpc("support_assist_decide", { _session: data.id, _accept: data.accept });
    const row = result.data as { status?: string } | null;
    return { ok: !result.error, status: row?.status ?? null };
  });

/**
 * The customer's presence. From an open editor it also carries the few permitted fields
 * and returns the changes waiting to be applied there; from any other page it is only
 * "the customer is here".
 */
export const assistPresenceFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id, product: z.enum(ASSIST_PRODUCTS), state: z.record(z.string().max(40), amount).nullable() }).parse(input))
  .handler(async ({ data, context }): Promise<AssistBeat> => {
    const state = data.state ? cleanAssistState(data.product, data.state) : null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = await context.supabase.rpc("support_assist_presence", { _session: data.id, _state: state as any });
    if (result.error) return { status: "over", reason: null };
    const row = result.data as { status?: string; reason?: string | null; expires_at?: string | null; actions?: Array<{ id: string; field: string; value: unknown; base: unknown }> } | null;
    if (row?.status !== "active") return { status: "over", reason: row?.reason ?? null };
    const actions: AssistPending[] = [];
    for (const a of row.actions ?? []) {
      if (!assistValueOk(data.product, a.field, a.value)) continue;
      actions.push({ id: a.id, field: a.field, value: a.value, base: typeof a.base === "string" || typeof a.base === "number" || typeof a.base === "boolean" ? a.base : null });
    }
    return { status: "active", expiresAt: row.expires_at ?? null, actions };
  });

export const ackAssistFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id, action: id, applied: z.boolean() }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: boolean }> => {
    const result = await context.supabase.rpc("support_assist_ack", { _session: data.id, _action: data.action, _applied: data.applied });
    return { ok: !result.error };
  });

/** "Stop Assistance" for the customer, and stopping or withdrawing a question for the operator. */
export const endAssistFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: boolean }> => {
    const result = await context.supabase.rpc("support_assist_end", { _session: data.id });
    return { ok: !result.error };
  });

// ---- Operator ----

export const loadRequestAssistFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ requestId: id }).parse(input))
  .handler(async ({ data, context }) => guarded(async () => {
    const desk = await (await import("./admin.server")).requireSupport(context.userId, { open: data.requestId });
    return (await import("./assist.server")).assistForRequest(context.userId, desk, data.requestId);
  }));

export const requestAssistFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ requestId: id, projectId: id, purpose: z.string().trim().min(3).max(ASSIST_PURPOSE_MAX), key: id }).parse(input))
  .handler(async ({ data, context }) => guarded(async () => {
    await (await import("./admin.server")).requireSupport(context.userId, { open: data.requestId });
    const row = await act(context.supabase.rpc("support_assist_request", {
      _request: data.requestId, _project: data.projectId, _purpose: data.purpose, _key: data.key,
    })) as { session_id?: string } | null;
    if (!row?.session_id) throw new Error("unavailable");
    return { sessionId: row.session_id };
  }));

/** One proposed change. It reaches the project only through the customer's own open editor. */
export const sendAssistActionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id, key: id, field: z.string().min(1).max(40), value: amount, base: amount.nullable() }).parse(input))
  .handler(async ({ data, context }) => guarded(async () => {
    const row = await act(context.supabase.rpc("support_assist_act", {
      _session: data.id, _key: data.key, _field: data.field, _value: data.value as AssistValue, _base: data.base as AssistValue,
    })) as { status?: string; reason?: string | null } | null;
    return { active: row?.status === "active", reason: row?.reason ?? null };
  }));

/**
 * Names of what the project of the operator's own running session already has (artwork
 * variants, photos, decorations, library music), for the preview and the choices offered.
 * Recorded once in the session history. Files themselves are served only by the
 * assist-media route, checked again on every request.
 */
export const loadAssistProjectFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id }).parse(input))
  .handler(async ({ data, context }) => guarded(async (): Promise<AssistProjectInfo> => {
    const viewed = await context.supabase.rpc("support_assist_viewed", { _session: data.id });
    if (viewed.error) throw new Error(viewed.error.message);
    if ((viewed.data as { status?: string } | null)?.status !== "active") return NO_ASSIST_PROJECT;
    return (await import("./assist-media.server")).assistProjectInfo(context.userId, data.id);
  }));

// ---- Administration: Admin and Super Admin ----

export const loadAssistAdminFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ filter: z.enum(["pending", "active", "done", "all"]), page: z.number().int().min(1).max(100000) }).parse(input))
  .handler(async ({ data, context }) => guarded(async () => {
    await (await import("./admin.server")).requireSupport(context.userId, "admin");
    return (await import("./assist.server")).assistAdminList(data.filter, data.page);
  }));

export const loadAssistSessionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id }).parse(input))
  .handler(async ({ data, context }) => guarded(async () => {
    await (await import("./admin.server")).requireSupport(context.userId, "admin");
    const session = await (await import("./assist.server")).assistDetail(data.id);
    if (!session) throw new Error("not_found");
    return session;
  }));

export const terminateAssistFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id }).parse(input))
  .handler(async ({ data, context }) => guarded(async () => {
    await (await import("./admin.server")).requireSupport(context.userId, "admin");
    await act(context.supabase.rpc("support_assist_terminate", { _session: data.id }));
    return { ended: true };
  }));

export const saveAssistSettingsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ enabled: z.boolean(), minutes: z.number().int().min(ASSIST_MINUTES_MIN).max(ASSIST_MINUTES_MAX) }).parse(input))
  .handler(async ({ data, context }) => guarded(async () => {
    await (await import("./admin.server")).requireSupport(context.userId, "admin");
    await act(context.supabase.rpc("support_assist_settings_save", { _enabled: data.enabled, _minutes: data.minutes }));
    return { saved: true };
  }));
