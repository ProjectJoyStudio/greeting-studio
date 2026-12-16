# Customer support (stage 1 of 8)

- One support system for every product. A request belongs to one customer (existing User ID) and has a reference `SUP-<number>` from a database sequence.
- Customers never write the support tables. Reads run as the signed-in customer (own-rows policies, column grants hide staff fields and storage paths); writes go only through support_create_request, support_send_message, support_mark_read and support_resolve_request, which take the customer from the session. Never pass a user ID from the browser.
- Every create/send carries a client key kept until the call succeeds; the database returns the existing row for a repeated key. Keep that when changing the forms — it is the duplicate protection.
- Attachments: files.server.ts only. The type is decided from the file's content (detectSupportFile), never from its name or the browser's type; 10 MB and 5 files per message (also a database trigger). The record is inserted before the file is written, the file goes to private R2 (B2 reserve) under users/<user>/support/<request>/<message>/, and customers get a five-minute signed link only after an own-row check. Never return object paths to the browser.
- Request context (model.ts supportContextFor) stores the section, a page path without query string and with long opaque segments removed, known project/order/generation IDs and a PJ- error reference. Never add tokens, passwords, payment data or free browser details.
- `internal` messages and `translations`, assignment, priority, category, retention_hold and delete_after are prepared for later orders and unused. Nothing deletes support history; retention is Order №27.
- Customers can mark a request resolved; a new message reopens it. `closed` is reserved for staff and is final.
- No operator, AI or system replies are written anywhere in stage 1. Never show a simulated reply.
- The floating button (SupportWidget, mounted once in __root.tsx) is an overlay, hidden on /admin, shared Memory Book viewing and the dashboard Support page. Texts sit in their own <span> and icons are hidden with a class instead of being removed, because browser page translation breaks conditional text nodes.
