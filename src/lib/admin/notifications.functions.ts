// Administrative Notifications page: server functions. The caller must be staff of the admin
// area (the existing is_admin rule the other admin lists use); financial details inside a
// notification are returned only to Admins and the Super Admin (is_full_admin).
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { NOTIF_CHANNELS, NOTIF_STATUSES, type NotifList, type NotifResult, type NotifStats } from "./notifications";

type Rpc = { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown }> };

async function staff(context: { supabase: unknown; userId: string }): Promise<{ full: boolean }> {
  const db = context.supabase as Rpc;
  const { data } = await db.rpc("staff_section", { _section: "notifications", _user_id: context.userId });
  if (data !== true) throw new Error("forbidden");
  const full = await db.rpc("is_full_admin", { _user_id: context.userId });
  return { full: full.data === true };
}

async function answered<T>(run: () => Promise<T>): Promise<NotifResult<T>> {
  try {
    return { ok: true, data: await run() };
  } catch (err) {
    return { ok: false, code: err instanceof Error && err.message === "forbidden" ? "forbidden" : "unavailable" };
  }
}

const moment = z.string().datetime({ offset: true }).nullable();

export const listAdminNotificationsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    status: z.enum(NOTIF_STATUSES).nullable(), channel: z.enum(NOTIF_CHANNELS).nullable(),
    type: z.string().regex(/^[\w.:-]{1,80}$/).nullable(), q: z.string().trim().min(1).max(120).nullable(),
    from: moment, to: moment, page: z.number().int().min(1).max(100000),
  }).parse(input))
  .handler(async ({ data, context }): Promise<NotifResult<NotifList>> => answered(async () => {
    const { full } = await staff(context);
    const { listNotifications } = await import("./notifications.server");
    return listNotifications(data, data.page, full);
  }));

export const loadAdminNotificationStatsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ from: moment, to: moment }).parse(input))
  .handler(async ({ data, context }): Promise<NotifResult<NotifStats>> => answered(async () => {
    await staff(context);
    const { notificationStats } = await import("./notifications.server");
    return notificationStats(data.from, data.to);
  }));
