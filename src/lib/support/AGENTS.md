# Customer support (stages 1–6 of 8)

- One support system for every product. A request belongs to one customer (existing User ID) and has a reference `SUP-<number>` from a database sequence.
- Customers never write the support tables. Reads run as the signed-in customer (own-rows policies, column grants hide staff fields and storage paths); writes go only through support_create_request, support_send_message, support_mark_read and support_resolve_request, which take the customer from the session. Never pass a user ID from the browser.
- Every create/send carries a client key kept until the call succeeds; the database returns the existing row for a repeated key. Keep that when changing the forms — it is the duplicate protection.
- Attachments: files.server.ts only. The type is decided from the file's content (detectSupportFile), never from its name or the browser's type; 10 MB and 5 files per message (also a database trigger). The record is inserted before the file is written, the file goes to private R2 (B2 reserve) under users/<user>/support/<request>/<message>/, and customers get a five-minute signed link only after an own-row check. Never return object paths to the browser.
- Request context (model.ts supportContextFor) stores the section, a page path without query string and with long opaque segments removed, known project/order/generation IDs and a PJ- error reference. Never add tokens, passwords, payment data or free browser details.
- The `internal` column of support_messages, category, retention_hold and delete_after are prepared for later orders and unused (`translations` is deprecated: stage 5 stores translations in support_translations); internal notes live in their own table (stage 4). Nothing deletes support history; retention is Order №27.
- Customers can mark a request resolved; a new message reopens it. `closed` is set by staff and final for the customer; staff can reopen it.
- Operator replies are written only by a signed-in administrator through support_admin_send_message. Never show a simulated, AI or system reply.
- The floating button (SupportWidget, mounted once in __root.tsx) is an overlay, hidden on /admin, shared Memory Book viewing and the dashboard Support page. Texts sit in their own <span> and icons are hidden with a class instead of being removed, because browser page translation breaks conditional text nodes.

## Administration and live updates (stage 2, /admin/customer-support)

- Rights are individual (stage 3). `support_can(user, permission)` is the one rule: Admin and Super Admin hold every permission, an active operator (support_operators) only the ones granted, and nothing without `view_requests`. `support_staff` = may view; `support_sees_all` = administrator or `manage_assignments`; `support_can_open(user, request)` = sees all, assigned to the user, unassigned within the user's products, or a permitted customer (`support_customer_permitted`: `view_all_customers`, or `view_customer_history` for customers with an active request assigned to the user). The server check (requireSupport), the staff database functions and the live-update policy all call these; never decide a right in a page.
- admin.server.ts and operators.server.ts read with server rights after requireSupport and never write. Replies, status, priority, accept, transfer, assign, availability, read marks and operator management run as the staff member (context.supabase.rpc) so the database checks the permission again and records the author.
- A staff reply sets the request to waiting_customer; a customer reply sets it back to open; "new" means open with first_response_at empty. Staff unread is individual: customer_message_count on the request minus the reader's own support_request_reads.seen_count (staff_unread_count is deprecated).
- Staff attachments are stored in the request owner's folder (ownerId = the request's customer), so the customer's own-rows rule shows them. Staff links are issued only after the staff check.
- Customers never receive a staff member's ID (author_id is not granted to browsers; it is added to messages only for staff).
- Live updates (live.ts): only support_requests is published; every message, status change and read mark updates that row. A signal is only a reason to reload from the server. Subscribe through useSupportLive, never at component scope; it is off while the customer panel is closed, waits while the tab is hidden, reloads once after a reconnect and falls back to a 20-second reload when the connection cannot be opened. Do not publish support_messages or subscribe without a reason to reload.
- The individual customer page shows only support data, the profile name/language/status and the status of projects named in that customer's requests, looked up with the customer's own ID. No email, payment or wallet data.

## Operators, permissions and assignment (stage 3)

- Only a Super Admin appoints, changes or deactivates operators and changes support settings (support_operator_save, support_settings_save; every change is kept in support_operator_events). Operators are never deleted. A job title grants nothing and appointing never touches user_roles.
- A new permission for a later support feature is added to `support_perms()` and SUP_PERMS, then checked with `support_can`.
- An operator without an admin role works at /admin/customer-support in SupportStaffShell (admin.tsx); AdminLayout and every other admin address stay closed to them. The shared pages take their links and controls from the viewer's rights (useSupportDesk, request.rights).
- Assignment changes only through support_set_assignee, which writes support_assignments (accepted, manual, auto, transfer, unassigned, released, priority). Accepting locks the request row, so two operators cannot take the same request. Lock order: request, then operator.
- Limit of simultaneous requests (open, in_progress, waiting_customer): personal max_active or support_settings.default_max_active. It applies to accepting, answering a free request, transfers and automatic assignment; manual assignment by an administrator may exceed it.
- Automatic assignment (off by default) picks the least loaded operator who is active, Online, seen within presence_seconds, may answer, works with the request's product and is below the limit; otherwise the request stays unassigned. It runs when a request is created, when an operator goes Online or reconnects, when settings switch it on and when a deactivated operator's requests are released. A failure there never blocks the customer.
- Presence is a heartbeat, not a connection: loadSupportDeskFn with present=true (an open support page, once a minute while the tab is visible) updates last_seen_at. Do not add a presence channel.
- Product sections are shown with sectionName (customer-support/i18n.ts); add a new section code to SUP_SECTIONS and its `sec_` text.

## Internal staff communication (stage 4)

- Internal chat (support_chats, _members, _messages, _attachments) and internal notes (support_notes) are closed to browsers and never joined into a customer read. Customer pages read only support_messages; never add a note or chat message there.
- Rights: `internal_chat` and `internal_notes` through `support_can`. A conversation is readable only when `support_chat_member(user, chat)` holds (the permission, so an active account, plus the team chat or own membership). chat.server.ts reads with server rights only after requireChat; messages, read marks and new conversations run as the employee (support_chat_send, support_chat_mark_read, support_chat_open_direct, support_add_note).
- A message may point to a support request (kind request/assist). The sender must be able to open it; what a reader sees of it (subject, status, link, transfer button) is computed from the reader's own rights in requestRefs. Never show request data from the sender's rights.
- Handing a request over from the chat calls the existing transferSupportRequestFn; do not add another assignment path.
- Chat files: files.server.ts storeChatAttachment (same content check, limits and verified write), under system/other/support-chat/<chat>/<message>/, linked for five minutes only after the membership check.
- Live: support_chats is published without message text (a new message changes its row; only participants hear it). ChatNotifier in the page Frame is the one subscription for it: it refreshes counters and open chat queries and announces a rising unread counter outside the chat pages. support_desk_signals (own row only) tells the previous and the new operator that an assignment changed, because the previous operator can no longer read the request row.
- Unread internal messages: support_chats.message_count minus the reader's support_chat_members.seen_count. For the team chat a member row is only a read mark.
- Customers see the operator's public display name from support_messages.author_name (filled by a trigger when the reply is written); author_id stays hidden from browsers.
- Nothing deletes chats or notes; support_chats.retention_hold and delete_after are for Order №27.

## Automatic translation (stage 5)

- The original text is never changed. Translations live in support_translations, one per original (message / chat / note) and target language, closed to browsers; they are attached to a read only after that read was authorized (translation.server.ts) and reused by every reader of that language.
- Loading never calls DeepL. It returns stored translations and queues missing ones; the page then calls translateSupportFn (useSupportTranslations), which checks the reader's right, claims waiting rows in the database (support_translation_claim: serialized, leased, limit-checked) and makes one request. Do not translate inside a load or a send.
- The target is the reader's language: a customer's current site language (replies only), a staff member's working language (support_staff_languages, else the account language) for everything they did not write. Staff targets never come from the browser.
- Nothing is sent when translation is off for the area, paused, over the daily/monthly limit, or when needsTranslation says the languages match (translation-model.ts). Internal texts are translated only into languages somebody actually reads.
- Links, e-mails, SUP- references, PJ- error codes and UUIDs are wrapped by protectText; a translation that lost one is discarded. Only message text goes to DeepL.
- The DeepL call is deeplTranslateDetect in src/lib/translation/deepl.server.ts (same key); the catalog engine order and its backup AI engine are not used here. Failures back off (1 min, 10 min, 1 h, then daily) and pause translation, never communication.
- Settings, limits and the optional price are changed only through support_translation_settings_save (is_full_admin, written to admin_audit_log). Costs are shown only from the price an administrator entered.
- Internal notes update live through support_note_signals (no text; notes permission plus the right to open the request).

## Joint customer assistance (stage 6)

- No impersonation and no staff writes to projects. A proposed change (support_assist_actions) is applied only by the customer's own open editor through useAssistEditor (its adapter uses the editor's own functions and limits), and that editor's ordinary saving stores it. No staff client or policy for a product table may be added.
- The only staff read of a project is assist-media.server.ts (order 25.1): the session's own operator, only while support_assist_check says it is active (re-checked on every call), only the session's project looked up with the customer's ID. Files are streamed by /api/support/assist-media (Bearer) and never returned as storage addresses, so nothing stays usable after the session ends; the operator page keeps them in memory and drops them (dropAssistMedia).
- The preview composition is what the customer's editor reports (project_state), not the saved rows, so both sides see the same unsaved state. Fields that are only shown are listed as read-only in assist-model.ts and can never be proposed.
- Never add to the permitted list: the video greeting length (it changes the price), voices, uploads, generated or uploaded music, page improvement, packs, final rendering, delivery or sharing.
- One adapter per open editor: two useAssistEditor hooks on one screen would overwrite each other's report.
- `joint_assistance` is the one permission an administrative role does not imply: `support_can` grants it only from an operator record. Keep that exception when touching support_can or support_desk_state.
- The only permitted changes are in assist-model.ts (assistValueOk) and, identically, in the database (support_assist_valid). Add a field in both, plus the editor adapter; never a paid, destructive, sharing, file or account action.
- A change is applied only when the field still holds the value the operator saw (`base`); otherwise it is recorded as a conflict and the customer's input stays.
- Every write is a checked database function run as the caller. support_assist_check ends a session lazily (time limit, 60 s without the customer's heartbeat, withdrawn permission, switched off); a function that called it returns a status instead of raising when the session was ended there, or the ending would be rolled back.
- Consent: support_assist_decide by the signed-in customer; a longer session is a new question. Off by default (support_assist_settings); only is_full_admin changes it (audit log).
- History (support_assist_events) cannot be updated or deleted; sessions and actions cannot be deleted. Removal is reserved for Order №27 (`app.support_retention`).
- Customer side: AssistanceBar (mounted once in __root.tsx) shows the question and the permanent Stop bar. The customer's sessions travel with supportUnreadFn. While joint assistance is switched on (assistOn) a signed-in customer page listens for its own support_assist_signals rows, so a question appears at once; while it is off nothing is subscribed. No heartbeat runs without an active session.
- Signing out calls support_assist_logout before the session is dropped (AuthContext); the 60-second presence timeout is only the fallback.

