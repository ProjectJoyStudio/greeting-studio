// Greeting Calendar: client-safe types and date helpers. Dates are plain
// "YYYY-MM-DD" strings and times "HH:MM" in the customer's calendar timezone; the
// database alone turns them into the moment of the next reminder.
/** The hard ceiling; the limit in force is the calendar setting message_max, enforced by the database. */
export const CALENDAR_MESSAGE_MAX = 500;

export type CalendarEvent = {
  id: string;
  /** The customer's own reminder text. */
  message: string;
  date: string;
  time: string;
  annual: boolean;
  /** Hourly reminders for this event are running today and can be stopped by acknowledging. */
  remindersActive: boolean;
};

export type CalendarData =
  | { ok: true; timezone: string; timezoneSource: "device" | "manual"; events: CalendarEvent[] }
  | { ok: false };

export type CalendarSaveError = "limit" | "too_long" | "access" | "not_found" | "timezone" | "failed";
export type CalendarAckResult = "acknowledged" | "already" | "closed" | "none" | "failed";
export type CalendarWriteResult = { ok: true } | { ok: false; code: CalendarSaveError };

const pad = (n: number) => String(n).padStart(2, "0");
export const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
export const partsOf = (date: string) => ({ y: Number(date.slice(0, 4)), m: Number(date.slice(5, 7)), d: Number(date.slice(8, 10)) });
export const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Today's date in the given IANA timezone. */
export function todayIn(timezone: string, now: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/** The date an event falls on in one year; 29 February moves to the 28th in other years, as the database does. */
export function occurrenceInYear(event: Pick<CalendarEvent, "date" | "annual">, year: number): string | null {
  const { y, m, d } = partsOf(event.date);
  if (!event.annual) return y === year ? event.date : null;
  if (year < y) return null;
  return ymd(year, m, Math.min(d, daysInMonth(year, m)));
}

/** The first occurrence on or after `today`, or null for a one-time event already past. */
export function nextOccurrence(event: Pick<CalendarEvent, "date" | "annual">, today: string): string | null {
  if (!event.annual) return event.date >= today ? event.date : null;
  const start = Math.max(partsOf(today).y, partsOf(event.date).y);
  for (let year = start; year <= start + 1; year += 1) {
    const on = occurrenceInYear(event, year);
    if (on && on >= today) return on;
  }
  return null;
}
