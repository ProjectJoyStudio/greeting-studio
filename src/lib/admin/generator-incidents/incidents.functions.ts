import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import {
  INCIDENT_PERMISSIONS,
  NO_INCIDENT_RIGHTS,
  STAFF_INCIDENT_STATES,
  mayIncident,
  mayViewIncidents,
  type IncidentBoard,
  type IncidentDetail,
  type IncidentGrantRow,
} from "./incidents";

type Result = { ok: boolean; code?: string };

const reason = z.string().trim().min(3).max(500);

const emptyBoard = (): IncidentBoard => ({
  ok: false, rights: NO_INCIDENT_RIGHTS, incidents: [], restrictions: [], generators: [],
  autoRestriction: false, reviewMinutes: 60, checkedAt: null,
});

/** The incident list. Every staff role of the admin panel may read it; nobody else. */
export const loadIncidentBoard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<IncidentBoard> => {
    const api = await import("./incidents.server");
    const rights = await api.incidentRights(context.userId);
    if (!mayViewIncidents(rights)) return emptyBoard();
    try {
      return await api.readIncidentBoard(rights);
    } catch (err) {
      console.error("Generator incidents could not be read:", err);
      return { ...emptyBoard(), rights };
    }
  });

/** The jobs and history of one incident. */
export const loadIncidentDetail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ incidentId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<IncidentDetail> => {
    const api = await import("./incidents.server");
    if (!mayViewIncidents(await api.incidentRights(context.userId))) return { ok: false, jobs: [], events: [] };
    try {
      return await api.readIncidentDetail(data.incidentId);
    } catch (err) {
      console.error("Incident details could not be read:", err);
      return { ok: false, jobs: [], events: [] };
    }
  });

/** Changes an incident's state. Needs the "manage incident state" permission. */
export const setIncidentState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    incidentId: z.string().uuid(),
    state: z.enum(STAFF_INCIDENT_STATES),
    reason,
  }).parse(input))
  .handler(async ({ data, context }): Promise<Result> => {
    const api = await import("./incidents.server");
    if (!mayIncident(await api.incidentRights(context.userId), "incident_manage")) return { ok: false, code: "forbidden" };
    try {
      await api.changeIncidentState(context.userId, data.incidentId, data.state, data.reason);
      return { ok: true };
    } catch (err) {
      console.error("Incident state change failed:", err);
      return { ok: false, code: "storage_unavailable" };
    }
  });

/** Stops new jobs for a model or a provider account. Needs the "restrict or restore" permission. */
export const restrictGeneratorAvailability = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    scope: z.enum(["model", "provider"]),
    target: z.string().min(1).max(120),
    reason,
    incidentId: z.string().uuid().nullable(),
  }).parse(input))
  .handler(async ({ data, context }): Promise<Result> => {
    const api = await import("./incidents.server");
    if (!mayIncident(await api.incidentRights(context.userId), "incident_restrict")) return { ok: false, code: "forbidden" };
    try {
      await api.restrictAvailability(context.userId, data.scope, data.target, data.reason, data.incidentId);
      return { ok: true };
    } catch (err) {
      console.error("Generator restriction failed:", err);
      return { ok: false, code: err instanceof Error && err.message === "unknown_generator" ? "unknown_generator" : "storage_unavailable" };
    }
  });

/** Lets a restricted generator take new jobs again. Needs the "restrict or restore" permission. */
export const restoreGeneratorAvailability = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ restrictionId: z.string().uuid(), reason }).parse(input))
  .handler(async ({ data, context }): Promise<Result> => {
    const api = await import("./incidents.server");
    if (!mayIncident(await api.incidentRights(context.userId), "incident_restrict")) return { ok: false, code: "forbidden" };
    try {
      await api.restoreAvailability(context.userId, data.restrictionId, data.reason);
      return { ok: true };
    } catch (err) {
      console.error("Generator restoration failed:", err);
      return { ok: false, code: "storage_unavailable" };
    }
  });

/** Who holds which incident permission. Super Admin only. */
export const loadIncidentGrants = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: boolean; rows: IncidentGrantRow[] }> => {
    const api = await import("./incidents.server");
    if (!(await api.incidentRights(context.userId)).superAdmin) return { ok: false, rows: [] };
    try {
      return { ok: true, rows: await api.listIncidentGrants() };
    } catch (err) {
      console.error("Incident permissions could not be listed:", err);
      return { ok: false, rows: [] };
    }
  });

/**
 * Grants or revokes one incident permission for one Admin or Editor. Only a
 * Super Admin may do it, never for their own account; roles are not changed.
 */
export const setIncidentGrantState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    userId: z.string().uuid(),
    permission: z.enum(INCIDENT_PERMISSIONS),
    grant: z.boolean(),
  }).parse(input))
  .handler(async ({ data, context }): Promise<Result> => {
    const api = await import("./incidents.server");
    if (!(await api.incidentRights(context.userId)).superAdmin) return { ok: false, code: "forbidden" };
    if (data.userId === context.userId) return { ok: false, code: "forbidden" };
    try {
      await api.setIncidentGrant(context.userId, data.userId, data.permission, data.grant);
      return { ok: true };
    } catch (err) {
      console.error("Incident permission change failed:", err);
      return { ok: false, code: err instanceof Error && err.message === "not_staff" ? "not_staff" : "storage_unavailable" };
    }
  });
