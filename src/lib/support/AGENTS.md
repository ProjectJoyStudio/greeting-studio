# Customer support (stages 1–2 of 8)

- One support system for every product. A request belongs to one customer (existing User ID) and has a reference `SUP-<number>` from a database sequence.
- Customers never write the support tables. Reads run as the signed-in customer (own-rows policies, column grants hide staff fields and storage paths); writes go only through support_create_request, support_send_message, support_mark_read and support_resolve_request, which take the customer from the session. Never pass a user ID from the browser.
- Every create/send carries a client key kept until the call succeeds; the database returns the existing row for a repeated key. Keep that when changing the forms — it is the duplicate protection.
- Attachments: files.server.ts only. The type is decided from the file's content (detectSupportFile), never from its name or the browser's type; 10 MB and 5 files per message (also a database trigger). The record is inserted before the file is written, the file goes to private R2 (B2 reserve) under users/<user>/support/<request>/<message>/, and customers get a five-minute signed link only after an own-row check. Never return object paths to the browser.
- Request context (model.ts supportContextFor) stores the section, a page path without query string and with long opaque segments removed, known project/order/generation IDs and a PJ- error reference. Never add tokens, passwords, payment data or free browser details.
- `internal` messages and `translations`, assignment, priority, category, retention_hold and delete_after are prepared for later orders and unused. Nothing deletes support history; retention is Order №27.
- Customers can mark a request resolved; a new message reopens it. `closed` is set by staff and final for the customer; staff can reopen it.
- Operator replies are written only by a signed-in administrator through support_admin_send_message. Never show a simulated, AI or system reply.
- The floating button (SupportWidget, mounted once in __root.tsx) is an overlay, hidden on /admin, shared Memory Book viewing and the dashboard Support page. Texts sit in their own <span> and icons are hidden with a class instead of being removed, because browser page translation breaks conditional text nodes.

## Administration and live updates (stage 2, /admin/customer-support)

- `public.support_staff(uuid)` is the single rule for who may work with support (now Admin and Super Admin). The server check (requireSupportStaff), the staff database functions and the live-update policy all call it; Order №22 adds operator permissions there, not in the pages.
- admin.server.ts reads with server rights after requireSupportStaff and never writes. Replies, status changes and staff read marks run as the administrator (context.supabase.rpc) so the database checks the role again and records the author in support_messages.author_id / support_status_history.actor_id.
- A staff reply sets the request to waiting_customer; a customer reply sets it back to open; "new" means open with first_response_at empty. Staff unread is one counter per request, shared by all staff.
- Staff attachments are stored in the request owner's folder (ownerId = the request's customer), so the customer's own-rows rule shows them. Staff links are issued only after the staff check.
- Customers never receive a staff member's ID (author_id is not granted to browsers; it is added to messages only for staff).
- Live updates (live.ts): only support_requests is published; every message, status change and read mark updates that row. A signal is only a reason to reload from the server. Subscribe through useSupportLive, never at component scope; it is off while the customer panel is closed, waits while the tab is hidden, reloads once after a reconnect and falls back to a 20-second reload when the connection cannot be opened. Do not publish support_messages or subscribe without a reason to reload.
- The individual customer page shows only support data, the profile name/language/status and the status of projects named in that customer's requests, looked up with the customer's own ID. No email, payment or wallet data.
