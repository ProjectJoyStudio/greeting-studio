// Admin → User Video Greetings: search, details, restore and the Super
// Admin's permission ticks. Every function checks its own permission on the
// server; the page's buttons only mirror it.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { MANUAL_CONFIRM_WORD } from "@/lib/cleanup/manual-input";
import {
  NO_PVG_RIGHTS,
  PVG_PAGE_SIZE,
  PVG_PERMISSIONS,
  PVG_SEARCH_FIELDS,
  PVG_STAGES,
  mayPvg,
  pvgErrorCode,
  type PvgDeletePlan,
  type PvgDeleteResult,
  type PvgErrorCode,
  type PvgGrantRow,
  type PvgProjectDetails,
  type PvgProjectRow,
  type PvgRights,
} from "./model";

type Failure = { ok: false; code: PvgErrorCode };
const failure = (err: unknown): Failure => ({ ok: false, code: pvgErrorCode(err instanceof Error ? err.message : "") });

/** The caller's own video greeting rights, for showing or hiding controls. */
export const loadMyPvgRights = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<PvgRights> => {
    try {
      return await (await import("./projects.server")).pvgRights(context.userId);
    } catch {
      return NO_PVG_RIGHTS;
    }
  });

const searchInput = z.object({
  field: z.enum(PVG_SEARCH_FIELDS).nullable(),
  value: z.string().trim().max(200),
  stage: z.enum([...PVG_STAGES, "unfinished"]).nullable(),
  page: z.number().int().min(0).max(100000),
});

/** One page of projects. Needs the "view" permission. */
export const searchUserPvgProjects = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => searchInput.parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true; rows: PvgProjectRow[]; total: number } | Failure> => {
    try {
      const api = await import("./projects.server");
      await api.requirePvg(context.userId, "pvg_view");
      return { ok: true, ...(await api.searchPvgProjects(data)) };
    } catch (err) {
      return failure(err);
    }
  });

const projectInput = z.object({ projectId: z.string().uuid() });

/** Records of one project; media links only with the "private media" permission. */
export const getUserPvgProject = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => projectInput.parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true; project: PvgProjectDetails } | Failure> => {
    try {
      const api = await import("./projects.server");
      const rights = await api.requirePvg(context.userId, "pvg_view");
      const project = await api.pvgProjectDetails(data.projectId, mayPvg(rights, "pvg_media"));
      return project ? { ok: true, project } : { ok: false, code: "not_found" };
    } catch (err) {
      return failure(err);
    }
  });

/** Restores a deleted project for its owner. Needs the "recover" permission. */
export const restoreUserPvgProject = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => projectInput.parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true; unconfirmedFiles: number } | Failure> => {
    try {
      const api = await import("./projects.server");
      await api.requirePvg(context.userId, "pvg_recover");
      return { ok: true, ...(await api.restorePvgProject(context.userId, data.projectId)) };
    } catch (err) {
      return failure(err);
    }
  });

/** Moves a project to the recycle bin. Needs the "move to recycle bin" permission. */
export const trashUserPvgProject = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => projectInput.parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true; purgeAfter: string | null } | Failure> => {
    try {
      const api = await import("./projects.server");
      const deletion = await import("./deletion.server");
      try {
        await api.requirePvg(context.userId, "pvg_trash");
      } catch (err) {
        await deletion.auditPvgDenied(context.userId, "trash", data.projectId);
        throw err;
      }
      return { ok: true, ...(await deletion.trashPvgProject(context.userId, data.projectId)) };
    } catch (err) {
      return failure(err);
    }
  });

/**
 * What a permanent removal of each chosen project would do, checked on the
 * server and without touching a file. Needs the "permanent deletion" permission.
 */
export const previewUserPvgDeletion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ projectIds: z.array(z.string().uuid()).min(1).max(PVG_PAGE_SIZE) }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true; plans: PvgDeletePlan[] } | Failure> => {
    try {
      const api = await import("./projects.server");
      await api.requirePvg(context.userId, "pvg_delete");
      const { pvgDeletePlan } = await import("./deletion.server");
      const plans: PvgDeletePlan[] = [];
      for (const id of [...new Set(data.projectIds)]) plans.push(await pvgDeletePlan(id));
      return { ok: true, plans };
    } catch (err) {
      return failure(err);
    }
  });

/**
 * Permanently removes ONE project's files from R2 and B2 after the typed
 * confirmation. Authorization and eligibility are established again for
 * every call; a batch on the page is a sequence of these calls. A refusal is
 * returned as a failed result and nothing is changed.
 */
export const permanentlyDeleteUserPvgProject = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ projectId: z.string().uuid(), confirm: z.string() }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true; result: PvgDeleteResult } | Failure> => {
    try {
      if (data.confirm !== MANUAL_CONFIRM_WORD) throw new Error("confirmation_required");
      const api = await import("./projects.server");
      const deletion = await import("./deletion.server");
      try {
        await api.requirePvg(context.userId, "pvg_delete");
      } catch (err) {
        await deletion.auditPvgDenied(context.userId, "permanent_delete", data.projectId);
        throw err;
      }
      const { projectId, state, code, counts } = await deletion.permanentlyDeletePvgProject(context.userId, data.projectId);
      return { ok: true, result: { projectId, state, code, counts } };
    } catch (err) {
      return failure(err);
    }
  });

/** Who holds which video greeting permission. Super Admin only. */
export const loadPvgGrants = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: boolean; rows: PvgGrantRow[] }> => {
    const api = await import("./projects.server");
    if (!(await api.pvgRights(context.userId)).superAdmin) return { ok: false, rows: [] };
    try {
      return { ok: true, rows: await api.listPvgGrants() };
    } catch (err) {
      console.error("Video greeting permissions could not be listed:", err);
      return { ok: false, rows: [] };
    }
  });

/**
 * Grants or revokes one permission for one Admin or Editor. Only a Super
 * Admin may do it, never for their own account; roles are not changed.
 */
export const setPvgGrantState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    userId: z.string().uuid(),
    permission: z.enum(PVG_PERMISSIONS),
    grant: z.boolean(),
  }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: boolean }> => {
    const api = await import("./projects.server");
    if (!(await api.pvgRights(context.userId)).superAdmin) return { ok: false };
    if (data.userId === context.userId) return { ok: false };
    try {
      await api.setPvgGrant(context.userId, data.userId, data.permission, data.grant);
      return { ok: true };
    } catch (err) {
      console.error("Video greeting permission change failed:", err);
      return { ok: false };
    }
  });
