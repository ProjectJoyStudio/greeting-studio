# Greeting Calendar (/dashboard/calendar)

- Reminder service only: the customer always sends greetings manually. Never add automatic greeting delivery, and no charge, credit debit or renewal without the owner's order.
- One calendar timezone per customer (greeting_calendar_preferences, IANA name validated against pg_timezone_names); events have no timezone of their own and recipients have none.
- An event stores the local date and time as written; only the database (greeting_calendar_next_reminder, via the event and timezone triggers) turns them into next_reminder_at, so daylight saving is handled in one place. Never compute that moment in TypeScript.
- Customers write only the event's own fields (column grants); next_reminder_at, acknowledged_at, last_reminder_at, reminder_count, current_occurrence_id, handled_through and schedule_set_at belong to the reminder scheduler and are written with server rights only.
- A linked greeting is a reference (kind + id) checked by the trigger to belong to the same customer; it never copies files and never changes that greeting's storage or retention. A reference whose greeting was later removed is shown as unavailable, not deleted.
- Customer server functions (calendar.functions.ts) run as the signed-in customer (requireSupabaseAuth + context.supabase), never with the admin client.

## Reminders (stage 2)

- The database decides everything about timing: greeting_calendar_tick schedules due events (index on next_reminder_at, bounded batch, advisory lock), greeting_calendar_claim hands out jobs (SKIP LOCKED, lease, per-minute provider limit), greeting_calendar_confirm_send rechecks right before submission, greeting_calendar_complete records the answer. reminders.server.ts only delivers and reports — never compute slots, day ends or retries in TypeScript.
- One occurrence = one event on one calendar day (greeting_calendar_occurrences). Hourly slots count from the first reminder; after a delay only the current slot is queued, and a reminder whose hour passed is expired, never sent late. Nothing is sent after the day ends in the customer's timezone.
- A reminder that may already have reached the provider (send started, no recorded answer) becomes "unknown" and is never sent again; "submitted" is provider acceptance, not delivery or reading.
- History (occurrences, notifications, attempts, incidents) is server-only, has no cascade to events, and is never deleted when an event is edited or deleted; those only cancel the running day's unsent reminders.
- Lock order is always event → occurrence → notification-of-that-occurrence updates; greeting_calendar_complete updates the event before the occurrence for the same reason. Keep it when changing these functions.
- Acknowledgement confirms the reminder, never that a greeting was sent. Email links carry an HMAC token per occurrence (CALENDAR_ACK_SECRET); loading the page never acknowledges, only the explicit button does. reminders.functions.ts is the one place that uses server rights without a signed-in customer, after checking that token.
- Email goes through the ReminderEmailProvider interface (email-provider.server.ts), chosen by greeting_calendar_reminder_config.email_provider. Never route reminders through the sign-in mail service. scheduler_enabled, delivery_enabled and the per-minute schedule are switched on only by the owner's order.
- The callback /api/public/greeting-calendar-reminders accepts only authenticateCronRequest.
