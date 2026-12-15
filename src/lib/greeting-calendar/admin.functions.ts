// Greeting Calendar administration server functions (order 17). Every one
// checks the caller on the server (Super Admin, Admin, or an Editor holding
// view_greeting_calendar) and only reads; there is no function here that
// changes or deletes calendar history.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  CAL_NOTIFICATION_FILTER_KEYS, CAL_OCCURRENCE_STATUSES, CAL_TROUBLE, NO_CALENDAR_ADMIN_RIGHTS,
  type CalGrantRow, type CalNotificationFilter, type CalResult, type CalendarAdminRights,
} from "./admin-model";

const api = () => import("./admin.server");
type Lib = Awaited<ReturnType<typeof api>>;

async function guarded<T>(userId: string, run: (lib: Lib) => Promise<T>): Promise<CalResult<T>> {
  try {
    const lib = await api();
    await lib.requireCalendarAdmin(userId);
    return { ok: true, data: await run(lib) };
  } catch (err) {
    return { ok: false, code: err instanceof Error && err.message === "forbidden" ? "forbidden" : "unavailable" };
  }
}

const id = z.string().uuid();
const optionalId = id.nullable();
const moment = z.string().datetime({ offset: true }).nullable();
const page = z.number().int().min(1).max(100000);

/** The caller's own rights, for showing or hiding the admin entry. */
export const loadMyCalendarAdminRights = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<CalendarAdminRights> => {
    try { return await (await api()).calendarAdminRights(context.userId); } catch { return NO_CALENDAR_ADMIN_RIGHTS; }
  });

export const loadCalendarStatsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ from: moment, to: moment }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, (lib) => lib.calendarStats(data.from, data.to)));

export const loadCalendarMonitorFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => guarded(context.userId, (lib) => lib.calendarMonitor()));

export const listCalendarCustomersFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ page }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, (lib) => lib.listCustomers(data.page)));

export const listCalendarEventsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ upcoming: z.boolean(), user: optionalId, page }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, (lib) => lib.listEvents({ upcoming: data.upcoming, user: data.user }, data.page)));

export const loadCalendarCustomerFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ userId: id }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, (lib) => lib.calendarCustomer(data.userId)));

export const listCalendarOccurrencesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    status: z.enum(CAL_OCCURRENCE_STATUSES).nullable(), trouble: z.enum(CAL_TROUBLE).nullable(),
    user: optionalId, event: optionalId, from: moment, to: moment, delivery: z.boolean(), page,
  }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, (lib) => lib.listOccurrences(data, data.page)));

export const listCalendarNotificationsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    status: z.enum(CAL_NOTIFICATION_FILTER_KEYS as [CalNotificationFilter, ...CalNotificationFilter[]]).nullable(),
    user: optionalId, event: optionalId, occurrence: optionalId, from: moment, to: moment, page,
  }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, (lib) => lib.listNotifications(data, data.page)));

export const loadCalendarEventFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ eventId: id }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, (lib) => lib.calendarEvent(data.eventId)));

export const loadCalendarOccurrenceFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ occurrenceId: id }).parse(input))
  .handler(async ({ data, context }) => guarded(context.userId, (lib) => lib.calendarOccurrence(data.occurrenceId)));

export const listCalendarIncidentsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => guarded(context.userId, (lib) => lib.listIncidents()));

/** Super Admin only: which Editors hold the calendar permission. */
export const loadCalendarGrantsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: boolean; rows: CalGrantRow[] }> => {
    try {
      const lib = await api();
      if (!(await lib.calendarAdminRights(context.userId)).superAdmin) return { ok: false, rows: [] };
      return { ok: true, rows: await lib.listCalendarGrants() };
    } catch {
      return { ok: false, rows: [] };
    }
  });

/** Grants or revokes the calendar permission. Only a Super Admin, never for their own account. */
export const setCalendarGrantFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ userId: id, grant: z.boolean() }).parse(input))
  .handler(async ({ data, context }): Promise<{ ok: boolean }> => {
    try {
      const lib = await api();
      if (!(await lib.calendarAdminRights(context.userId)).superAdmin || data.userId === context.userId) return { ok: false };
      await lib.setCalendarGrant(context.userId, data.userId, data.grant);
      return { ok: true };
    } catch {
      return { ok: false };
    }
  });
