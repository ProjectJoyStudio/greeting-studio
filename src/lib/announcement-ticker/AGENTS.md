# Announcement ticker ("Бегущая строка")

- Both tables (announcement_ticker_messages, announcement_ticker_settings) are service-role only; ticker.server.ts is the only reader and writer, so drafts, titles and staff data never reach a browser.
- Visibility is derived at request time from stored publication/starts_at/ends_at (tickerStateOf, activeTicker). Never add a scheduler, cron job or status-flipping job for it: the site must show and expire messages on page load alone.
- Every management server function calls requireTicker (Super Admin, or the single manage_announcement_ticker permission in admin_permissions); grants are Super-Admin-only, never for oneself, audited. Do not add further ticker permissions.
- Pages that may show the ticker are listed explicitly in tickerLocationOf (model.ts); SiteLayout and DashboardLayout only mount the component. A new page shows no ticker until it is added there — never mount it in an editor, viewer, payment, upload or admin layout.
- A message is publishable only with a text in the fallback language; changing the fallback language is refused while a live message lacks it. Text is rendered as plain React text, links are same-site paths checked by tickerLinkProblem on save and again on display.
- Every create, edit, publish, unpublish, schedule, duplicate, delete, settings change and refused access is written to admin_audit_log (announcement_ticker.*).
