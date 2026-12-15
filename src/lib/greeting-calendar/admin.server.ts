// Greeting Calendar administration, server side. READ-ONLY: this file only
// selects. The history tables are closed to browsers, so every read uses
// server rights after the caller's own rights were checked. Lease tokens and
// acknowledgement secrets are never selected.
import {
  CALENDAR_ADMIN_PERMISSION, CAL_NOTIFICATION_FILTERS, CAL_PAGE_SIZE, NO_CALENDAR_ADMIN_RIGHTS,
  type CalAccessKind, type CalAttempt, type CalCustomer, type CalCustomerRow, type CalEventDetail, type CalEventRow, type CalGrantRow, type CalIncident,
  type CalMonitor, type CalNotification, type CalNotificationFilter, type CalOccurrence, type CalOccurrenceDetail, type CalOccurrenceStatus,
  type CalPage, type CalScheduleChange, type CalStats, type CalTrouble, type CalendarAdminRights,
} from "./admin-model";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function service(): Promise<any> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

/** Super Admin and Admin always; an Editor only with the one calendar permission. Unreadable rights are no rights. */
export async function calendarAdminRights(userId: string): Promise<CalendarAdminRights> {
  try {
    const { staffStanding } = await import("@/lib/admin/generators/permissions.server");
    const standing = await staffStanding(userId);
    if (standing.superAdmin) return { allowed: true, superAdmin: true };
    if (standing.role === "admin") return { allowed: true, superAdmin: false };
    return { allowed: standing.role !== null && standing.permissions.includes(CALENDAR_ADMIN_PERMISSION), superAdmin: false };
  } catch (err) {
    console.error("Greeting Calendar administration rights could not be read; nothing is allowed.", err);
    return NO_CALENDAR_ADMIN_RIGHTS;
  }
}

export async function requireCalendarAdmin(userId: string): Promise<CalendarAdminRights> {
  const rights = await calendarAdminRights(userId);
  if (!rights.allowed) throw new Error("forbidden");
  return rights;
}

/** Editors and whether each holds the calendar permission (Admins need none). Super Admin view only. */
export async function listCalendarGrants(): Promise<CalGrantRow[]> {
  const { listStaffGrants } = await import("@/lib/admin/generators/permissions.server");
  const rows = await listStaffGrants([CALENDAR_ADMIN_PERMISSION]);
  return rows.filter((r) => r.role === "editor").map((r) => ({ userId: r.userId, email: r.email, granted: r.permissions.length > 0 }));
}

export async function setCalendarGrant(actor: string, userId: string, grant: boolean): Promise<void> {
  const { setStaffGrant } = await import("@/lib/admin/generators/permissions.server");
  await setStaffGrant(actor, userId, CALENDAR_ADMIN_PERMISSION, grant, "greeting_calendar");
}

const fail = (what: string, error: unknown): never => {
  console.error(`Greeting Calendar administration: ${what} could not be read.`, error);
  throw new Error("unavailable");
};

type Paged = { data: unknown[] | null; error: { code?: string } | null; count: number | null };
/** One screenful. A page past the end is an empty page, not an error. */
async function paged<T>(what: string, query: { range: (a: number, b: number) => PromiseLike<Paged> }, page: number): Promise<CalPage<T>> {
  const start = (page - 1) * CAL_PAGE_SIZE;
  const { data, error, count } = await query.range(start, start + CAL_PAGE_SIZE - 1);
  if (error && error.code !== "PGRST103") fail(what, error);
  return { rows: (data ?? []) as T[], total: count ?? 0, page, pageSize: CAL_PAGE_SIZE };
}

export async function calendarStats(from: string | null, to: string | null): Promise<CalStats> {
  const db = await service();
  const { data, error } = await db.rpc("greeting_calendar_admin_stats", { _from: from, _to: to });
  if (error || !data) fail("statistics", error);
  return data as CalStats;
}

export async function calendarMonitor(): Promise<CalMonitor> {
  const db = await service();
  const { data, error } = await db.rpc("greeting_calendar_admin_monitor");
  if (error || !data) fail("monitoring", error);
  const { reminderEmailProvider } = await import("./email-provider.server");
  const monitor = data as Omit<CalMonitor, "provider_ready">;
  return { ...monitor, hours: monitor.hours ?? [], provider_ready: reminderEmailProvider(monitor.config.email_provider) !== null };
}

export async function listCustomers(page: number): Promise<CalPage<CalCustomerRow>> {
  const db = await service();
  const result = await paged<Omit<CalCustomerRow, "access">>("customers", db.from("greeting_calendar_preferences")
    .select("user_id, timezone, timezone_source, language, created_at", { count: "exact" })
    .order("created_at", { ascending: false }).order("user_id"), page);
  // Access of the shown customers only: active paid, active free, expired, or none (calendar merely opened).
  const kinds = new Map<string, CalAccessKind>();
  if (result.rows.length) {
    const { data, error } = await db.from("greeting_calendar_access").select("user_id, expires_at, price_credits").in("user_id", result.rows.map((r) => r.user_id));
    if (error) fail("customer access", error);
    const now = Date.now();
    for (const a of (data ?? []) as Array<{ user_id: string; expires_at: string; price_credits: number }>) {
      kinds.set(a.user_id, new Date(a.expires_at).getTime() <= now ? "expired" : a.price_credits > 0 ? "paid" : "free");
    }
  }
  return { ...result, rows: result.rows.map((r) => ({ ...r, access: kinds.get(r.user_id) ?? "none" })) };
}

const EVENT = "id, user_id, message, recipient_name, occasion, reminder_date, reminder_time, repeats_annually, next_reminder_at, current_occurrence_id, schedule_set_at, reminder_count, last_reminder_at, created_at, updated_at";

export async function listEvents(filter: { upcoming: boolean; user: string | null }, page: number): Promise<CalPage<CalEventRow>> {
  const db = await service();
  let q = db.from("greeting_calendar_events").select(EVENT, { count: "exact" });
  if (filter.user) q = q.eq("user_id", filter.user);
  if (filter.upcoming) {
    q = q.gt("next_reminder_at", new Date().toISOString()).is("current_occurrence_id", null).order("next_reminder_at").order("id");
  } else {
    q = q.order("created_at", { ascending: false }).order("id");
  }
  return paged("events", q, page);
}

export async function calendarCustomer(userId: string): Promise<CalCustomer> {
  const db = await service();
  const [summary, events] = await Promise.all([
    db.rpc("greeting_calendar_admin_customer", { _user: userId }),
    db.from("greeting_calendar_events").select(EVENT).eq("user_id", userId).order("reminder_date").order("id").limit(500),
  ]);
  if (summary.error || !summary.data) fail("customer", summary.error);
  if (events.error) fail("customer events", events.error);
  const s = summary.data as Omit<CalCustomer, "userId" | "eventRows">;
  return { userId, preferences: s.preferences ?? null, events: s.events, events_upcoming: s.events_upcoming, occurrences: s.occurrences, eventRows: (events.data ?? []) as CalEventRow[] };
}

const OCCURRENCE = "id, event_id, user_id, occurrence_date, timezone, first_reminder_at, ends_at, message, recipient_name, occasion, status, stop_reason, acknowledged_at, acknowledged_via, submitted_count, failed_count, missed_count, last_submitted_at, closed_at, created_at";
type StoredOccurrence = Omit<CalOccurrence, "delivery_reported" | "delivered">;

export type OccurrenceFilter = {
  status: CalOccurrenceStatus | null; trouble: CalTrouble | null; user: string | null; event: string | null;
  from: string | null; to: string | null; delivery: boolean;
};

export async function listOccurrences(f: OccurrenceFilter, page: number): Promise<CalPage<CalOccurrence>> {
  const db = await service();
  let q = db.from("greeting_calendar_occurrences").select(OCCURRENCE, { count: "exact" });
  if (f.status) q = q.eq("status", f.status);
  if (f.trouble === "affected") q = q.or("failed_count.gt.0,missed_count.gt.0,status.eq.missed");
  if (f.trouble === "clean") q = q.eq("failed_count", 0).eq("missed_count", 0).neq("status", "missed");
  if (f.user) q = q.eq("user_id", f.user);
  if (f.event) q = q.eq("event_id", f.event);
  if (f.from) q = q.gte("first_reminder_at", f.from);
  if (f.to) q = q.lt("first_reminder_at", f.to);
  const result = await paged<StoredOccurrence>("occurrences", q.order("first_reminder_at", { ascending: false }).order("id"), page);
  // Delivery reports exist only when a provider sends them; counted for the shown rows only.
  const reported = new Map<string, { reported: number; delivered: number }>();
  if (f.delivery && result.rows.length) {
    const { data, error } = await db.from("greeting_calendar_notifications").select("occurrence_id, status")
      .in("occurrence_id", result.rows.map((r) => r.id)).not("delivery_status", "is", null).limit(2000);
    if (error) fail("delivery reports", error);
    for (const row of (data ?? []) as Array<{ occurrence_id: string; status: string }>) {
      const entry = reported.get(row.occurrence_id) ?? { reported: 0, delivered: 0 };
      entry.reported += 1;
      if (row.status === "delivered") entry.delivered += 1;
      reported.set(row.occurrence_id, entry);
    }
  }
  return {
    ...result,
    rows: result.rows.map((r) => ({
      ...r,
      delivery_reported: f.delivery ? reported.get(r.id)?.reported ?? 0 : null,
      delivered: f.delivery ? reported.get(r.id)?.delivered ?? 0 : null,
    })),
  };
}

const NOTIFICATION = "id, occurrence_id, event_id, user_id, slot, scheduled_for, expires_at, status, stop_reason, attempts, processed_at, submitted_at, provider, provider_message_id, delivery_status, delivery_updated_at, last_error_kind, last_error, created_at";
type StoredNotification = Omit<CalNotification, "occurrence_status" | "acknowledged_at">;

export type NotificationFilter = {
  status: CalNotificationFilter | null; user: string | null; event: string | null; occurrence: string | null; from: string | null; to: string | null;
};

export async function listNotifications(f: NotificationFilter, page: number): Promise<CalPage<CalNotification>> {
  const db = await service();
  let q = db.from("greeting_calendar_notifications").select(NOTIFICATION, { count: "exact" });
  if (f.status) q = q.in("status", [...CAL_NOTIFICATION_FILTERS[f.status]]);
  if (f.user) q = q.eq("user_id", f.user);
  if (f.event) q = q.eq("event_id", f.event);
  if (f.occurrence) q = q.eq("occurrence_id", f.occurrence);
  if (f.from) q = q.gte("scheduled_for", f.from);
  if (f.to) q = q.lt("scheduled_for", f.to);
  const result = await paged<StoredNotification>("notifications", q.order("scheduled_for", { ascending: false }).order("id"), page);
  const ack = new Map<string, { status: string; acknowledged_at: string | null }>();
  const ids = [...new Set(result.rows.map((r) => r.occurrence_id))];
  if (ids.length) {
    const { data, error } = await db.from("greeting_calendar_occurrences").select("id, status, acknowledged_at").in("id", ids);
    if (error) fail("acknowledgements", error);
    for (const row of (data ?? []) as Array<{ id: string; status: string; acknowledged_at: string | null }>) ack.set(row.id, row);
  }
  return {
    ...result,
    rows: result.rows.map((r) => ({ ...r, occurrence_status: ack.get(r.occurrence_id)?.status ?? null, acknowledged_at: ack.get(r.occurrence_id)?.acknowledged_at ?? null })),
  };
}

/** The event as it is now; null when the customer deleted it (its history stays). */
export async function calendarEvent(eventId: string): Promise<CalEventDetail> {
  const db = await service();
  const [event, changes] = await Promise.all([
    db.from("greeting_calendar_events").select(EVENT).eq("id", eventId).maybeSingle(),
    // Recorded schedule changes stay after the event is edited or deleted; newest first.
    db.from("greeting_calendar_schedule_changes")
      .select("id, change, changed_at, old_date, old_time, old_annual, old_timezone, new_date, new_time, new_annual, new_timezone")
      .eq("event_id", eventId).order("changed_at", { ascending: false }).order("id").limit(100),
  ]);
  if (event.error) fail("event", event.error);
  if (changes.error) fail("schedule changes", changes.error);
  return { eventId, event: (event.data ?? null) as CalEventRow | null, changes: (changes.data ?? []) as CalScheduleChange[] };
}

export async function calendarOccurrence(id: string): Promise<CalOccurrenceDetail | null> {
  const db = await service();
  const occ = await db.from("greeting_calendar_occurrences").select(OCCURRENCE).eq("id", id).maybeSingle();
  if (occ.error) fail("occurrence", occ.error);
  if (!occ.data) return null;
  const stored = occ.data as StoredOccurrence;
  const [event, notifications] = await Promise.all([
    db.from("greeting_calendar_events").select(EVENT).eq("id", stored.event_id).maybeSingle(),
    db.from("greeting_calendar_notifications").select(NOTIFICATION).eq("occurrence_id", id).order("slot").limit(200),
  ]);
  if (event.error) fail("event", event.error);
  if (notifications.error) fail("notifications", notifications.error);
  const rows = (notifications.data ?? []) as StoredNotification[];
  let attempts: CalAttempt[] = [];
  if (rows.length) {
    const found = await db.from("greeting_calendar_notification_attempts")
      .select("notification_id, attempt, started_at, finished_at, outcome, provider, provider_message_id, error_kind, error")
      .in("notification_id", rows.map((r) => r.id)).order("started_at").limit(2000);
    if (found.error) fail("attempts", found.error);
    attempts = (found.data ?? []) as CalAttempt[];
  }
  return {
    occurrence: { ...stored, delivery_reported: rows.filter((r) => r.delivery_status !== null).length, delivered: rows.filter((r) => r.status === "delivered").length },
    event: (event.data ?? null) as CalEventRow | null,
    notifications: rows.map((r) => ({ ...r, occurrence_status: stored.status, acknowledged_at: stored.acknowledged_at })),
    attempts,
  };
}

export async function listIncidents(): Promise<CalIncident[]> {
  const db = await service();
  const { data, error } = await db.from("greeting_calendar_reminder_incidents")
    .select("id, kind, severity, status, first_seen_at, last_seen_at, hits, detail, resolved_at")
    .order("last_seen_at", { ascending: false }).limit(50);
  if (error) fail("incidents", error);
  return ((data ?? []) as Array<Omit<CalIncident, "detail"> & { detail: unknown }>)
    .map((r) => ({ ...r, detail: JSON.stringify(r.detail ?? {}).slice(0, 600) }));
}
