// Greeting Calendar server functions. Every call runs as the signed-in customer,
// so the database's own-rows rules decide what can be read or changed.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { CALENDAR_MESSAGE_MAX, type CalendarAckResult, type CalendarData, type CalendarEvent, type CalendarSaveError, type CalendarWriteResult } from "./model";

const timezone = z.string().min(1).max(64).regex(/^[A-Za-z0-9_+\-/]+$/);
const LANGUAGES = ["en", "ru", "uk", "pl", "de", "fr"] as const;

function writeError(message: string): CalendarSaveError {
  if (message.includes("calendar_event_limit")) return "limit";
  if (message.includes("calendar_message_too_long")) return "too_long";
  if (message.includes("calendar_access_required")) return "access";
  if (message.includes("calendar_timezone")) return "timezone";
  return "failed";
}

export const loadGreetingCalendarFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ deviceTimezone: timezone.nullable(), language: z.enum(LANGUAGES).optional() }).parse(input))
  .handler(async ({ data, context }): Promise<CalendarData> => {
    const db = context.supabase;
    const uid = context.userId;
    const read = () => db.from("greeting_calendar_preferences").select("timezone, timezone_source, language").eq("user_id", uid).maybeSingle();
    let pref = (await read()).data;
    if (!pref) {
      // First visit: remember the device's timezone; an unknown name falls back to UTC until the customer chooses one.
      const first = await db.from("greeting_calendar_preferences").insert({ user_id: uid, timezone: data.deviceTimezone ?? "UTC", timezone_source: "device" });
      if (first.error && data.deviceTimezone) await db.from("greeting_calendar_preferences").insert({ user_id: uid, timezone: "UTC", timezone_source: "device" });
      pref = (await read()).data;
    }
    if (!pref) return { ok: false };
    // Reminder emails are written in the language the customer last used on the calendar.
    if (data.language && pref.language !== data.language) {
      await db.from("greeting_calendar_preferences").update({ language: data.language }).eq("user_id", uid);
    }

    const events = await db.from("greeting_calendar_events")
      .select("id, message, recipient_name, occasion, reminder_date, reminder_time, repeats_annually, current_occurrence_id")
      .eq("user_id", uid).order("reminder_date").order("id").limit(500);
    if (events.error) return { ok: false };

    const list: CalendarEvent[] = (events.data ?? []).map((r) => ({
      id: r.id,
      message: r.message ?? `${r.occasion} — ${r.recipient_name}`,
      date: r.reminder_date,
      time: r.reminder_time.slice(0, 5),
      annual: r.repeats_annually,
      remindersActive: r.current_occurrence_id !== null,
    }));
    return { ok: true, timezone: pref.timezone, timezoneSource: pref.timezone_source === "manual" ? "manual" : "device", events: list };
  });

const eventInput = z.object({
  id: z.string().uuid().nullable(),
  message: z.string().trim().min(1).max(CALENDAR_MESSAGE_MAX),
  date: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  annual: z.boolean(),
});

export const saveGreetingCalendarEventFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => eventInput.parse(input))
  .handler(async ({ data, context }): Promise<CalendarWriteResult> => {
    // Only the event's own four fields are written; an existing greeting link and the earlier
    // recipient and occasion of an old event are left to the database.
    const fields = { message: data.message, reminder_date: data.date, reminder_time: data.time, repeats_annually: data.annual };
    const table = context.supabase.from("greeting_calendar_events");
    const result = data.id
      ? await table.update(fields).eq("id", data.id).eq("user_id", context.userId).select("id")
      : await table.insert({
          ...fields, user_id: context.userId,
          // Earlier required fields, kept filled for history and the admin lists.
          recipient_name: "—", occasion: data.message.replace(/\s+/g, " ").slice(0, 120).trim(),
        }).select("id");
    if (result.error) return { ok: false, code: writeError(result.error.message) };
    if (!result.data?.length) return { ok: false, code: "not_found" };
    return { ok: true };
  });

export const deleteGreetingCalendarEventFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<CalendarWriteResult> => {
    const { error } = await context.supabase.from("greeting_calendar_events").delete().eq("id", data.id).eq("user_id", context.userId);
    return error ? { ok: false, code: "failed" } : { ok: true };
  });

export const setGreetingCalendarTimezoneFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ timezone, source: z.enum(["device", "manual"]) }).parse(input))
  .handler(async ({ data, context }): Promise<CalendarWriteResult> => {
    const { data: rows, error } = await context.supabase.from("greeting_calendar_preferences")
      .update({ timezone: data.timezone, timezone_source: data.source }).eq("user_id", context.userId).select("user_id");
    if (error) return { ok: false, code: writeError(error.message) };
    return rows?.length ? { ok: true } : { ok: false, code: "not_found" };
  });

// "Acknowledged — stop reminders" in the calendar: confirms the reminder for today's
// occurrence of the customer's own event. It says nothing about a greeting being sent.
export const acknowledgeGreetingCalendarEventFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<CalendarAckResult> => {
    const { data: result, error } = await context.supabase.rpc("greeting_calendar_acknowledge_event", { _event_id: data.id });
    if (error) return "failed";
    return result === "acknowledged" || result === "already" || result === "closed" || result === "none" ? result : "failed";
  });
