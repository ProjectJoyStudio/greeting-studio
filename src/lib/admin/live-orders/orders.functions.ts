// Admin → User Live Cards: search, details, restore, recycle bin and the
// Super Admin's permission ticks. Every function checks its own permission on
// the server; the page's buttons only mirror it.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  LIVE_PERMISSIONS,
  LIVE_STAGES,
  NO_LIVE_RIGHTS,
  SEARCH_FIELDS,
  liveErrorCode,
  mayLive,
  type LiveErrorCode,
  type LiveGrantRow,
  type LiveOrderDetails,
  type LiveOrderRow,
  type LiveRights,
} from "./model";

type Failure = { ok: false; code: LiveErrorCode };
const failure = (err: unknown): Failure => ({ ok: false, code: liveErrorCode(err instanceof Error ? err.message : "") });

/** The caller's own Live Cards rights, for showing or hiding controls. */
export const loadMyLiveRights = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<LiveRights> => {
    try {
      return await (await import("./orders.server")).liveRights(context.userId);
    } catch {
      return NO_LIVE_RIGHTS;
    }
  });

const searchInput = z.object({
  field: z.enum(SEARCH_FIELDS).nullable(),
  value: z.string().trim().max(200),
  stage: z.enum([...LIVE_STAGES, "deleted_any"]).nullable(),
  page: z.number().int().min(0).max(100000),
});

/** One page of Live Card orders. Needs the "view" permission. */
export const searchUserLiveOrders = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => searchInput.parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true; rows: LiveOrderRow[]; total: number } | Failure> => {
    try {
      const api = await import("./orders.server");
      await api.requireLive(context.userId, "live_view");
      return { ok: true, ...(await api.searchLiveOrders(data)) };
    } catch (err) {
      return failure(err);
    }
  });

const orderInput = z.object({ userId: z.string().uuid(), key: z.string().uuid() });

/** Records of one order; media links only with the "private media" permission. */
export const getUserLiveOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => orderInput.parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true; order: LiveOrderDetails } | Failure> => {
    try {
      const api = await import("./orders.server");
      const rights = await api.requireLive(context.userId, "live_view");
      const order = await api.liveOrderDetails(data.userId, data.key, mayLive(rights, "live_media"));
      return order ? { ok: true, order } : { ok: false, code: "not_found" };
    } catch (err) {
      return failure(err);
    }
  });

/** Restores a deleted order for its owner. Needs the "recover" permission. */
export const restoreUserLiveOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => orderInput.parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true; restored: number; notRestored: number; unconfirmedFiles: number } | Failure> => {
    try {
      const api = await import("./orders.server");
      await api.requireLive(context.userId, "live_recover");
      return { ok: true, ...(await api.restoreLiveOrder(context.userId, data.userId, data.key)) };
    } catch (err) {
      return failure(err);
    }
  });

/** Moves an order to the recycle bin. Needs the "delete" permission and a typed confirmation. */
export const trashUserLiveOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => orderInput.extend({ confirm: z.literal("DELETE") }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: true } | Failure> => {
    try {
      const api = await import("./orders.server");
      await api.requireLive(context.userId, "live_delete");
      await api.trashLiveOrder(context.userId, data.userId, data.key);
      return { ok: true };
    } catch (err) {
      return failure(err);
    }
  });

/** Who holds which Live Cards permission. Super Admin only. */
export const loadLiveGrants = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: boolean; rows: LiveGrantRow[] }> => {
    const api = await import("./orders.server");
    if (!(await api.liveRights(context.userId)).superAdmin) return { ok: false, rows: [] };
    try {
      return { ok: true, rows: await api.listLiveGrants() };
    } catch (err) {
      console.error("Live Cards permissions could not be listed:", err);
      return { ok: false, rows: [] };
    }
  });

/**
 * Grants or revokes one Live Cards permission for one Admin or Editor. Only a
 * Super Admin may do it, never for their own account; roles are not changed.
 */
export const setLiveGrantState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    userId: z.string().uuid(),
    permission: z.enum(LIVE_PERMISSIONS),
    grant: z.boolean(),
  }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: boolean }> => {
    const api = await import("./orders.server");
    if (!(await api.liveRights(context.userId)).superAdmin) return { ok: false };
    if (data.userId === context.userId) return { ok: false };
    try {
      await api.setLiveGrant(context.userId, data.userId, data.permission, data.grant);
      return { ok: true };
    } catch (err) {
      console.error("Live Cards permission change failed:", err);
      return { ok: false };
    }
  });
