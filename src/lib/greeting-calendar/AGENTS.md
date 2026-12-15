# Greeting Calendar (/dashboard/calendar)

- Reminder service only: the customer always sends greetings manually. Never add automatic greeting delivery, and no charge, credit debit or renewal without the owner's order.
- One calendar timezone per customer (greeting_calendar_preferences, IANA name validated against pg_timezone_names); events have no timezone of their own and recipients have none.
- An event stores the local date and time as written; only the database (greeting_calendar_next_reminder, via the event and timezone triggers) turns them into next_reminder_at, so daylight saving is handled in one place. Never compute that moment in TypeScript.
- Customers write only the event's own fields (column grants); next_reminder_at, acknowledged_at, last_reminder_at, reminder_count, current_occurrence_id, handled_through and schedule_set_at belong to the reminder scheduler and are written with server rights only.
- A linked greeting is a reference (kind + id) checked by the trigger to belong to the same customer; it never copies files and never changes that greeting's storage or retention. A reference whose greeting was later removed is shown as unavailable, not deleted.
- Customer server functions (calendar.functions.ts) run as the signed-in customer (requireSupabaseAuth + context.supabase), never with the admin client.
- An event's text is `message` (order 18). recipient_name, occasion and the greeting link are deprecated: never offered to customers, never dropped; the event trigger keeps the two text columns filled for history and the admin lists.

## Reminders (stage 2)

- The database decides everything about timing: greeting_calendar_tick schedules due events (index on next_reminder_at, bounded batch, advisory lock), greeting_calendar_claim hands out jobs (SKIP LOCKED, lease, per-minute provider limit), greeting_calendar_confirm_send rechecks right before submission, greeting_calendar_complete records the answer. reminders.server.ts only delivers and reports — never compute slots, day ends or retries in TypeScript.
- One occurrence = one event on one calendar day (greeting_calendar_occurrences). Hourly slots count from the first reminder; after a delay only the current slot is queued, and a reminder whose hour passed is expired, never sent late. Nothing is sent after the day ends in the customer's timezone.
- A reminder that may already have reached the provider (send started, no recorded answer) becomes "unknown" and is never sent again; "submitted" is provider acceptance, not delivery or reading.
- History (occurrences, notifications, attempts, incidents) is server-only, has no cascade to events, and is never deleted when an event is edited or deleted; those only cancel the running day's unsent reminders.
- Lock order is always event → occurrence → notification-of-that-occurrence updates; greeting_calendar_complete updates the event before the occurrence for the same reason. Keep it when changing these functions.
- Acknowledgement confirms the reminder, never that a greeting was sent. Email links carry an HMAC token per occurrence (CALENDAR_ACK_SECRET); loading the page never acknowledges, only the explicit button does. reminders.functions.ts is the one place that uses server rights without a signed-in customer, after checking that token.
- Email goes through the ReminderEmailProvider interface (email-provider.server.ts), chosen by greeting_calendar_reminder_config.email_provider. Never route reminders through the sign-in mail service. scheduler_enabled, delivery_enabled and the per-minute schedule are switched on only by the owner's order.
- The callback /api/public/greeting-calendar-reminders accepts only authenticateCronRequest.

## Administration (stage 3, /admin/greeting-calendar)

- Read-only: admin.server.ts and admin.functions.ts only select. Never add a function there that changes or deletes events, occurrences, notifications, attempts or incidents, and never select lease_token or the acknowledgement secret.
- Every admin function calls requireCalendarAdmin on the server (Super Admin, Admin, or an Editor holding view_greeting_calendar; grants are Super-Admin-only, never for oneself, audited). The menu entry and pages only reflect that.
- Counters come from the database functions greeting_calendar_admin_stats / _monitor / _customer; lists are filtered and paged in the database (25 rows). Do not load whole tables into the page or count in TypeScript.
- An occurrence is "affected by a technical failure" when failed_count > 0, missed_count > 0 or status = 'missed' (same rule in SQL, the partial index and occurrenceAffected). It is never reported as customer inactivity; "completed_unacknowledged" never claims the email was read or ignored.
- Monitoring states come from schedulerState/deliveryState (admin-model.ts): switched off, or on but never run, is never "operational". Delivery without a provider report is shown as "not reported", never as delivered.
- Filters, tabs and pages live in the URL through readCalSearch/mergeCalSearch, shared by all calendar admin routes.

## Access and renewal (stage 4)

- greeting_calendar_access_terms (one row) is the only source of the access price and duration. Every activation, renewal and consent compares the terms the caller was shown with it in the database and refuses a difference; never pass a price from the browser as the amount to charge.
- Access is granted only by greeting_calendar_access_grant (service-only, advisory lock per customer, one completed period per request key, unique credit transaction per period). Credits go through credit_wallets and credit_transactions (source 'greeting_calendar_access', reference_id = period id); greeting_calendar_access_periods records terms and outcomes, never amounts moved — it is not a ledger.
- A paid automatic renewal needs consent_price and consent_months equal to the current terms; a terms change never edits customers' access rows or consents. Free terms never read or change the wallet. Nothing here ever buys credits.
- greeting_calendar_reminders_allowed = access not expired. The scheduler marks an expired customer's event day not_eligible and moves on; the event trigger refuses customer changes without access but never blocks the scheduler's own bookkeeping or deletion.
- access.functions.ts is the second place that uses server rights: the customer id always comes from the session. The "Access and Renewal" admin page (prices, credit transactions) is for is_full_admin only, not for the calendar view permission; saving terms runs as the administrator so the database checks the role and writes admin_audit_log.

## Settings and final integration (stage 5, /admin/greeting-calendar/settings)

- Every editable calendar setting is a column of the one-row greeting_calendar_reminder_config; the database functions read it at run time. Never hard-code a limit, batch size or threshold that has a column there, and never add a second settings table or page.
- Settings are changed only by greeting_calendar_save_settings, called as the administrator (is_full_admin, version check, ranges, conflict rules, admin_audit_log with previous and new values). settings-model.ts repeats the ranges and conflict rules for the form only; change both together. email_provider and site_url are not editable there.
- Email delivery cannot be saved as on while no adapter is registered in email-provider.server.ts (and the database refuses it while email_provider is 'none'). The per-minute schedule is created only by the owner's order, never from this page.
- Lowered limits (max_events, message_max) are checked only on insert or when the text changes; they never remove or shorten stored events. activations_enabled closes first activations only, never renewals.
- greeting_calendar_schedule_changes is written only by the event and timezone triggers and has no update or delete path (service_role holds SELECT only). Nothing is backfilled into it.
- Retention: greeting_calendar_history_cleanup runs inside the scheduler pass, at most once an hour, one bounded batch; it removes only closed occurrences older than history_retention_months that no event points to and that have no waiting reminder. NULL (the default) deletes nothing.
- Alert thresholds only create incidents (scheduler_inactive, queue_delay, queue_growing, delivery_failures) through greeting_calendar_note_incident; no external alert is sent until the owner approves a channel.
- Admin lists show the customer's text through calText (message, falling back to the earlier occasion and recipient).
