# Greeting Calendar (/dashboard/calendar)

- Reminder service only: the customer always sends greetings manually. Never add automatic greeting delivery, and no charge, credit debit or renewal without the owner's order.
- One calendar timezone per customer (greeting_calendar_preferences, IANA name validated against pg_timezone_names); events have no timezone of their own and recipients have none.
- An event stores the local date and time as written; only the database (greeting_calendar_next_reminder, via the event and timezone triggers) turns them into next_reminder_at, so daylight saving is handled in one place. Never compute that moment in TypeScript.
- Customers write only the event's own fields (column grants); next_reminder_at, acknowledged_at, last_reminder_at and reminder_count are for the later reminder stages and are written with server rights only.
- A linked greeting is a reference (kind + id) checked by the trigger to belong to the same customer; it never copies files and never changes that greeting's storage or retention. A reference whose greeting was later removed is shown as unavailable, not deleted.
- Server functions run as the signed-in customer (requireSupabaseAuth + context.supabase), never with the admin client.
