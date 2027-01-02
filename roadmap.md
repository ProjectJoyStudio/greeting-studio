# Order 81 — Create Card Face Detection and Counting
- [x] Create Card-only bounded region detector replaces the native/fallback maximum-count rule: unique evidence, supported confidence clusters, centre/scale/overlap duplicate suppression, area resampling and modest head-roll scans. No changes to Live Cards/PVG detectors, model routing or detection services.
- [x] Orientation and transparency are baked into the existing-size JPEG; device worker and independent server verification use jpeg-js on the exact same upload bytes and the same detector. Local counting has a terminable worker; preparation, upload, loading and server operations have bounded UI waits.
- [x] Server confirmation remains authoritative. Reservations use a server-chosen minimum provisional count, never the customer estimate as proof; existing atomic photo/combined-face limits are still enforced on confirmation. Default five photographs/five faces and configured compatible-model restrictions are preserved.
- [x] Confirmed per-photo/combined counts, six-language discrepancy explanation and explicit verification retry/removal for pending photos; failed new photos preserve accepted photos. Workspace/operation guards prevent old progress, notifications and completion from resetting another session. Existing generation receives verified counts through the unchanged Order 80 pipeline.
- [x] Migration 0217 adds nullable detector-version metadata and a service-only, owner/order-locked confirmation wrapper with immutable checksum checks. Existing records are not bulk rewritten; active photos of open packages upgrade on owner reads/verification, removed/closed historical references retain their old contract. No files, credits, allowances, prices, retention rules or schedules changed.
- [x] Existing documentation updated and focused region regression cases retained, not executed. Automatic compilation passed; runtime and detection accuracy were not checked.
- [ ] Accuracy and device/runtime verification require separate owner approval. The original problematic photograph was not supplied; code weaknesses were identified, but its exact false-positive cause is unproven. Small, obscured, strongly turned faces and difficult lighting can still fail; thresholds have not been empirically calibrated. No tests, audits, browser checks, external provider calls, paid generations or test accounts performed. Tutorial remains deferred to Order 82.

# Order 79.1 — Administration for Independent Greeting Card Orders
- [x] Existing User Greeting Cards interface retained: compact expandable orders, 25-order search pages and 25-card detail pages, six-language summaries/statuses, individual titles, timestamps, storage previews, music history and existing confirmation controls.
- [x] Read-only views group persistent package-owned cards under recorded credit purchases (split wallet rows count once); separate additional recorded purchases, card/user/package/purchase/draft search, recorded price and quantity, successful/unfinished/completed cards, pending reservations and remaining allowance. Historical missing amounts/boundaries are marked unknown, never reconstructed from current tariffs.
- [x] Completion is derived from allowance exhaustion, no unresolved reservation and terminal individual cards; one card delivery never completes the remaining independent cards. Legacy closed/expired history is not reopened. Card/draft copies are deduplicated in counts.
- [x] Independent recovery targets the exact card, preserves its configuration and original deadline, and never changes package selection, allowance, credits or another card. Delivered cards are exact-file free re-download only; expired/unavailable cards remain protected. Existing staff authorization, action/refusal history and explicit DELETE safeguards remain; music history is projected to non-financial details for individually authorized staff without financial rights.
- [x] Bounded read-only retention planning uses each independent card's own recorded delivery/deletion and exact draft identity; legacy history retains original grouping. Saving settings recalculates only eligible deadlines with compare-and-set. Cleanup protects unfinished independent cards, unused root allowance and shared photo references; no cleanup switch or schedule was changed.
- [x] Overview/Customers Create Card completion counts use fully completed package records, while the existing Create Card page separately shows completed cards, purchased orders, pending and unused generations. Financial records and accounting amounts are never copied or multiplied.
- [x] Migrations 0213–0216 add only derived service-only views/functions and a purchase-read index; no customer, credit, file, delivery or allowance rows were migrated. Order 79 migration and Order 80 prompt enhancement unchanged.
- [x] Documentation and focused rule tests saved; automatic compilation passed. Tests intentionally not run.
- [ ] Runtime restoration/deletion, retention-setting saves, provider storage checks, search interactions and desktop/tablet/mobile behavior require separate owner approval. Missing historical purchase boundaries and original card records cannot be invented; no tests, audits, browser checks, provider calls, paid generations or test accounts were performed.

# Order 80 — Intelligent Greeting Card Prompt Enhancement
- [x] Create Card-only customer/prepared limits default to 3,000 characters, with configurable fields in existing Generators → Create Card settings; saves use existing generator settings, full-administrator authorization plus generator-primary permission and existing audit logging. No schema migration or stored customer-data changes.
- [x] Frontend counter and validation, voice-input parity, backend validation, exact original-description persistence and draft saves remove Create Card's 1,000-character truncation; lowering a limit never truncates an unchanged historical description.
- [x] One existing configured text-model request translates and enhances descriptions in all six languages. Professional greeting-card instructions respect explicit style, composition, people and original-language lettering, allow appropriate artistic details, and reserve space for the independent greeting editor. Complete structured output is required; unusable/overlong results never reach an image provider.
- [x] Owner-verified photo metadata distinguishes photograph and detector counts; explicit customer people remain authoritative. Private references, face-detection/upload limits and checks remain unchanged.
- [x] Explicit common portrait/landscape/square requests and supported numerical ratios reach existing adapters; cached provider prompt/format limits are checked without provider calls. Main and mobile Create Card previews use actual image dimensions without cropping; square remains the default. Unknown capabilities are not invented; unsupported requests receive six-language recovery messages.
- [x] Prepared prompts remain on the same attempt, with strict owner-scoped read/write confirmation before image submission. Existing reservation, queue, independent-card, allowance, credit and retention rules remain unchanged. Live Cards/shared legacy preparation, other products and provider assignments/credentials unchanged.
- [x] Documentation and focused rule tests written; tests intentionally not run. Automatic compilation passed; runtime behavior was not exercised.
- [ ] Runtime/model-output, photo resemblance/people count, and device verification require separate owner approval; provider metadata can be absent or outdated, uncommon orientation wording may need an explicit numerical ratio, and existing adapter size grids/provider constraints still apply. No tests, audits, browser checks, external provider calls, paid generations or test accounts authorized. No Order 81 tutorial.

# Order 79 — Independent Greeting Cards and Persistent Purchased Allowance
- [x] Migrations 0207–0212: root packages retain paid quantities/credits and reservations; cards have independent editing/music/delivery contexts. Backfilled 38 open, unexpired cards; completed/expired historical orders are not reopened, files are not moved or deleted and no allowances are granted twice.
- [x] Purchases retain saved tariffs and wallet spend, with durable predecessor-count replay protection and a wallet fence against parallel different-device purchases while unused paid allowance or an unresolved reserved generation exists.
- [x] Every independent card is listed in My Cards; saved, unfinished, completed and remaining allowance records have owner-scoped pages. Download/share closes only the selected card and starts its own original retention clock; existing PNG/MP4 delivery and staff authorization are reused.
- [x] Exact card-ID/package relationships, card-keyed configuration loading, serialized autosave, stale-response guards, persistent pending-request recovery and six-language card counters/recovery messages; free entitlement remains separate.
- [x] Personal-photo panel has distinct loading/preparation/local detection/server verification/error states, reload controls and immutable per-card private reference associations; existing algorithm, limits and server validation unchanged.
- [x] Existing documentation and project memory updated; automatic compilation passed. No tests, audits, browser/device checks, provider verification calls, paid generations or test accounts were performed.
- [ ] Runtime verification requires separate owner approval. Historical exact photo selections remain unknown where no record exists; shared reference sources remain protected with their open generation package and can outlive an individual delivered card.

# Order 78 — Personal Photo Upload in Create Card
- [x] Database: `reserve_create_card_photo` now saves the face count with the new photo record (the INSERT supplied four values for five columns); ownership, open-order and limit checks and server-only access unchanged.
- [x] Create Card shows separate concise messages for photo preparation, upload, storage and server verification in six languages; face-count, no-face and limit messages unchanged.
- [x] Server and browser diagnostics record the failed step and a fixed code through the existing log output; raw database or storage text is no longer passed to the customer.
- [x] Live Cards database function, messages and behavior, storage, generator settings, credits and security unchanged.
- [ ] By request: no tests, audits, browser checks, provider calls or paid generations performed; the upload itself remains unverified at runtime.

# Order 77 — Gift Card Activation Dialog
- [x] The signed-out recipient's inline sign-in/registration block is replaced by the existing modal dialog, opened directly by “Activate Gift”.
- [x] The dialog keeps the localized explanation and localized Sign In/Register links, with prominent full-width mobile actions, a two-column wider layout, the built-in close control and bounded viewport height.
- [x] The original gift URL and return-after-authentication behavior are unchanged; signed-in recipients keep direct activation with no additional dialog.
- [x] All six existing languages, redemption, authentication, credits, security, database, storage and unrelated pages remain unchanged.
- [ ] By request: no tests, audits, browser checks, provider calls or paid generations performed; runtime appearance remains unverified.

# Order 76.1 — Catalog Button Visibility
- [x] “Create Your Own Card” keeps the gold-to-burgundy gradient and white text in every state; the selected category remains clearly marked.
- [x] Catalog category buttons and search fields use opaque existing card surfaces and explicit foreground/placeholder colors; controls sit above noninteractive decorative layers.
- [x] Existing `/catalog/create-your-own` route, six-language labels, responsive layout, editor, templates and catalog behavior unchanged.
- [x] No database or storage changes.
- [ ] By request: no tests, audits, browser checks, provider calls or paid generations performed; runtime appearance remains unverified.

# Order 76 — Website Background Clarity and Text Contrast
- [x] Existing theme configuration now carries an adjustable section overlay (0–100%, default 0%) and a Light/Dark direct-text setting; drafts, frozen publication snapshots and public loading use the same existing reader. No database migration.
- [x] Existing theme editor: overlay slider and text selector in EN/RU/UK/PL/DE/FR; background opacity, brightness and contrast controls remain separate and unchanged.
- [x] The fixed 62% veil is replaced by the saved setting. Homepage, shared public-information headers and the eligible customer dashboard header use the same rules; only explicitly marked headings/subtitles change colour, while cards, buttons, dialogs, navigation and other surfaces keep their own colours.
- [x] Existing real desktop/mobile site previews receive both settings through the current in-memory draft preview. Theme/page visibility and scheduling are unchanged; disabling the theme removes all added attributes and restores the standard appearance.
- [ ] By request: no tests, audits, browser checks, provider calls or paid generations performed.

# Order 75 — Targeted Storage and Database Access Protection
- [x] Confirmed the saved Security findings and the current policies, bucket privacy, references and customer readers; no additional scan or broad audit.
- [x] Migrations 0204–0205: six private buckets retain their location/privacy; website read rules now require exact published references, ownership or existing section grants; library reads require active tracks or music staff. Legacy owner signing requires the actual storage owner, never only a customer-editable reference.
- [x] R2 site resolver checks the caller-scoped database publication/permission predicate; generic privileged music signing removed. Library tracks require exact references; legacy customer audio keeps caller-scoped storage rules, and existing product lifecycle checks remain.
- [x] Raw voice preview records stay voice-staff only; customer DTOs omit preparation timestamps/character counts, while active playback remains through the existing server functions. Direct inactive-voice playback requests denied.
- [x] Raw recovery settings and tariff rows stay full-administrator only; customer restoration returns only availability/fee, and existing customer price functions remain unchanged. Public taxonomy filters active/visible rows while catalog staff retain all authorized records and writes.
- [x] Public catalog signing uses the same exact-reference check for legacy and R2 files. Download/share/ad-mode authorization, prices, personal voices, Memory Book sharing/editing/offline exports and language copy not changed.
- [x] Platform compilation after the targeted code changes: build OK. Database policy readback confirmed migration 0204; the additional physical-owner binding is in migration 0205.
- [ ] Authorized runtime verification remains pending: no tests, browser checks, provider calls, paid generations or new scans performed, as requested. Previously issued signed links can remain usable until their original expiry.

# Order 74.2 — First Free Greeting IP Rate Protection
- [x] Database: migration 0203 — on/off switch and restriction duration added to the existing free-card settings; protected address-activity list (keyed identifier only, removed two days after last use); counted gate in front of the atomic claim; the atomic claim refuses calls that skipped the gate while it is on; settings save and status extended, Activity Log records kept.
- [x] Existing First Free Greeting panel: switch, request limit, counting window, restriction duration and the number of addresses restricted now. Restrictions end by themselves (1 minute to 1 day).
- [x] Address read only from one infrastructure-written header named in server configuration (FIRST_FREE_TRUSTED_IP_HEADER); forwarded-for style headers are never accepted; without the setting the switch cannot be turned on.
- [x] Repeats of a granted request and recovery after a technical failure are not counted; paid products are not touched; CAPTCHA, verified email, atomic claim and daily allowance unchanged. Six languages.
- [ ] Owner action before use: confirm in STAGING which header the hosting writes with the real visitor address, save its name as FIRST_FREE_TRUSTED_IP_HEADER, then switch the limit on. It was not confirmed here that Lovable Cloud provides such a header; nothing was activated.
- [ ] This is a custom limit, not a platform feature: counting is done in the database on every new free-card request while the switch is on. Customers behind one shared address (office, mobile carrier) share one count.
- [ ] If the switch is on and a request arrives without the trusted address, new free cards are refused.
- [ ] By request: tests (updated, not run), audits, browser checks, provider calls and paid generations not performed.

# Order 74.1 — First Free Greeting CAPTCHA (Cloudflare Turnstile)
- [x] Database: migration 0202 — the "always off" lock on the existing CAPTCHA switch is replaced by a server-checked activation; protected single-use list of passed checks; the atomic claim consumes one pass when the switch is on; settings are saved through a service-only, Super Admin-checked function (old one retired).
- [x] Customer challenge on the Create Card free-card button, loaded only while the switch is on; token verified on the server with Cloudflare before the atomic claim; missing, invalid, expired and reused tokens are refused; direct requests without a pass are refused by the database.
- [x] Existing switch in the First Free Greeting panel can be turned on only when both keys are saved; turning off is always possible; changes go to the Activity Log. Switch remains off.
- [x] Customer and admin texts in six languages.
- [ ] Owner actions before use: create the Turnstile widget at Cloudflare, save the two keys (TURNSTILE_SITE_KEY, TURNSTILE_SECRET_KEY) in the project secrets, then switch the check on. Nothing was connected or activated.
- [ ] Not verified against Cloudflare: no provider call was made, so the live exchange is untested. Verification failures refused before the claim are not added to "Rejected today".
- [ ] By request: tests (updated, not run), audits, browser checks, provider calls and paid generations not performed. IP limiting stays deferred.

# Order 74 — First Free Greeting Abuse Protection
- [x] Database changes: migrations 0199–0201; three service-only protected tables, atomic claim, recovery identity trigger, scoped availability and audited Super Admin settings.
- [x] Confirmed-email checks, protected HMAC normalized-email identity surviving account deletion, existing failure/manual restoration retained.
- [x] One ordinary card/one free attempt: order, entitlement, session, identity and daily counter commit atomically; same-session replay returns the original grant. Legacy direct claim RPC no longer callable by customers.
- [x] Extend the existing First Free Greeting panel with Super Admin-only daily cap (100 accepted claims per UTC day, owner-selected), preparation-only IP values, locked-off CAPTCHA switch, daily accepted/rejected/remaining counters and audited settings saves; EN/RU/UK/PL/DE/FR.
- [x] Existing image reservation, recovery, photos, library music availability, paid-music prohibition and credit logic reused unchanged.
- [x] Owner answer: IP limiting deferred in Order 74; built, switched off, in Order 74.2.
- [x] Owner daily allowance: 100 accepted claims per UTC day, saved with the existing Activity Log; CAPTCHA off and IP enforcement deferred.
- [x] Turnstile challenge and server verification completed in Order 74.1 (still off; keys not configured).
- [ ] Historical deleted accounts whose email was already lost cannot be reconstructed; live historical identities are backfilled. Counters start at deployment, not historical totals or finished-image counts.
- [ ] By request: tests (updated, not run), audits, browser checks, provider calls and paid generations not performed.

# Order 73.1.1 — Live Cards Draft Corrections
- [x] Removing the last photograph of a photo-only draft offers "Delete Draft" or "Continue Editing"; deletion needs a second explicit confirmation and uses the existing recycle-bin rules (restore stays a staff action). The typed description stays in the field; paid attempts stay with the draft and are named in the confirmation.
- [x] A kept draft is shown as "Draft without photographs" on the Live Cards page and in the account list.
- [x] Deleted photo-only drafts are listed in Admin → Deleted Live Cards, one row per project and only while the project has no picture or animation; preview needs the existing private-files permission, restore the existing restore permission, rules and Activity Log entries.
- [x] Six languages. No database changes.
- [ ] Permanent deletion of a deleted photo-only draft is not offered in that list (not requested); it remains with the existing verified order cleanup.
- [ ] The "Draft without photographs" note on the Live Cards page appears after the customer chooses to keep the draft; after reopening later, the status is shown in the account list.
- [ ] Not run by request: file deletions, tests, audits, browser checks, provider calls and paid generations.

# Order 73.1 — Live Cards Photo-Only Drafts
- [x] A project with uploaded photographs and no picture is listed as a draft in the customer account ("Unfinished live greeting cards") and in Admin → User Live Cards, using the same project record the first picture continues — never a second entry.
- [x] "Continue" reopens the project with its photographs; delete uses the existing recycle-bin rules, restore the existing staff restore (same permissions, same audit).
- [x] Photographs are part of the existing verified R2/B2 order cleanup; an unfinished draft that was not deleted has no deadline and is never removed automatically.
- [x] Admin details show the photographs and their recorded R2/B2 states; previews only with the existing private-files permission.
- [x] Six languages. Database: migrations 0197–0198 (staff list and details functions only; no new tables, nothing deleted).
- [ ] Not run by request: file deletions, tests, audits, browser checks, provider calls and paid generations.

# Order 73 — Personal Photos in Live Cards
- [x] Starting picture with or without personal photographs; optional photos panel on the picture step, in all six languages (existing Create Card wording reused).
- [x] Default five photographs and five faces in total; separate Live Cards limits per model in the existing generator settings (changes written to the Activity Log).
- [x] Create Card upload, local face detection, independent server verification and generator compatibility reused with a "live_card" product; Create Card behaviour unchanged.
- [x] Photographs stored privately in R2/B2 under the Live Cards project, independent of Create Card orders (migration 0196).
- [x] Photographs go only to compatible engines in the requested picture shape; a requested photograph is sent or the engine is refused, never dropped.
- [x] Photographs checked before a new attempt package is charged; the same photographs stay with the request through the queue and retries.
- [x] Photo files included in the existing file search and the existing verified Live Cards order cleanup.
- [ ] No Live Cards start-image engine is confirmed photo-compatible yet: the owner must choose and switch on a compatible engine (none was activated).
- [x] Projects with photographs but no picture are listed as drafts — Order 73.1.
- [ ] Not run by request: tests (written, not run), audits, browser and device checks, provider calls and paid generations.

# Order 72.4 — Musical Greeting Card Recovery and Refunds

- [x] Migration 0195: two fields on the card video-file record (last outcome re-check, extra preparations granted), two service-only Super Admin functions (recovery, refund), and a rule that a refunded composition can no longer be attached or turned into a video file.
- [x] Recovery actions in the existing MP4 panel (Super Admin only): "Check outcome again" re-reads the earlier provider job through the existing processor and never resubmits; "Confirm failure" is accepted only for an unresolved file, after a re-check when a provider job is known, and only two hours after the earlier run was sent; "Prepare again" runs the existing preparation with all of its switches and checks and is possible only after a definite failure.
- [x] Refund: only for a definitely failed, undelivered file with a recorded charge of the composition used by that file; uses the shared credit refund (original balance categories, exact recorded amount, one refund per charge). Library music, delivered results and picture-generation charges cannot be refunded. The open order returns to "no music", so the PNG stays available.
- [x] Panel shows order ID, customer ID, status, failure reason, music and charge, and previous attempts; wording in EN/RU/UK/PL/DE/FR. Each action requires a reason (10–500 characters) and is written to the Activity Log ("Musical card video recovery", "Music charge refunded for an undelivered card"; the refund entry is financial and hidden from Editors).
- [x] Automatic retries, music generation, tariffs, storage, cleanup, accounting rules, other products and all switches unchanged. No refund, recovery action, test, audit, browser check, provider call or paid generation was performed.
- [ ] "Check outcome again" and "Prepare again" need the MP4 service to be configured, and "Prepare again" also needs the relevant music switches on and the customer's order still open.
- [ ] A file whose request was sent without a recorded provider identity cannot be re-read automatically; the Super Admin confirms its failure by hand after checking the video service account.
- [ ] Only the composition used by the failed video file is refundable here; other paid compositions of the same order are not.
- [ ] After a refund the customer's chosen music is reset to "no music"; the refunded composition stays listed in the customer's history as refunded and cannot be chosen.
- Changed files: new src/lib/music/mp4-recovery.ts, mp4-recovery.test.ts (not run), recovery-copy.ts; new src/components/admin/music/Mp4RecoveryList.tsx; src/lib/music/processing-admin.functions.ts, card-mp4.server.ts, AGENTS.md; src/components/admin/music/MusicTariffsPanel.tsx; src/components/music/MusicHistory.tsx; src/components/admin/activity-log/action-names.ts; generated database types; migration 0195.

# Order 72.3 — Independent Library Music Control

- [x] Migration 0194: new switch library_enabled in the existing music settings record, off by default; the existing audited Super Admin switch function accepts it and requires a recent background callback, enabled job processing and the enabled MP4 step — never a generator, provider key, tariff or the paid switches.
- [x] Attaching a library track checks the library switch; attaching a paid composition keeps checking "customer music access". Preparing a new or retried video file follows the switch of the chosen kind; an already accepted library video file keeps its record.
- [x] Server readiness: library music requires its switch plus background processing, R2/B2 storage, the MP4 service (endpoint and key), job processing and the MP4 switch. Paid readiness rules unchanged.
- [x] Customer panel: library choice and the "Choose" button follow library readiness; instrumental and song choices follow their existing availability switches (no new switches); a current selection stays visible. Wording in EN/RU/UK/PL/DE/FR.
- [x] Administrator: the new switch appears with the existing music switches (Super Admin only), with its own confirmation and explanation in six languages; changes are written to the Activity Log under the existing "Music switch changed" entry.
- [x] First free card keeps library music; tariffs, charging, refunds, scheduler, storage and other products untouched. No switch, service, generator or provider was turned on.
- [x] Automatic compilation passed; readiness cases added to the existing test file but not run. No tests, audits, browser checks, provider calls or paid generations performed.
- [ ] Activation (owner): the library switch cannot be turned on until background processing reports a recent run, job processing is on, and the MP4 service is configured and switched on.
- [ ] "Processing new jobs" is shared: it is needed for library video files and is also one of the conditions for paid generation (which additionally needs its own switches, so it does not start by itself).
- [ ] Turning the library switch off stops new attachments and new video files for library music; customers with a library track already chosen keep the selection but must wait for the switch or choose "No music".
- Changed files: src/lib/music/readiness.ts, readiness.test.ts, operations.ts, operations.server.ts, operations.functions.ts, card-delivery-copy.ts, AGENTS.md; src/components/greeting-card/CardMusicPanel.tsx; src/components/admin/music/MusicActivationPanel.tsx; generated database types; migration 0194.

# Order 72.2 — Complete Music Functionality in Create Card

- [x] Confirmed by reading code and database that the four choices (no music, free library music, paid instrumental, paid personalized song), separate first/repeat tariffs, price shown before confirmation, credit debit/refund and duplicate-charge protection, first-free-card library-only guards, PNG without music, static-image MP4 with full audio, actual-file download/share, stop-on-leave and single playback already exist. Nothing rebuilt; tariff values untouched (Create Card: instrumental 2/1 credits up to 30 s, song 3/1 credits up to 120 s).
- [x] Missing connection: a video file whose preparation definitely failed permanently blocked the order. Migration 0193 adds retry_count and failure_history and lets the owner's next Download/Share prepare it again from the current finished card and chosen music, at most twice, free of charge; the earlier failure is kept. Uncertain outcomes still wait for staff review. Each attempt's RunPod time is recorded separately in Provider Finance.
- [x] Missing connection: the chosen music is shown by its title with its own player instead of an internal identifier; library tracks are labelled free.
- [x] Missing connection: video-file states and refusal reasons are worded for customers in EN/RU/UK/PL/DE/FR instead of raw codes, including a note that the video is made from the card as it looked when the button was pressed.
- [x] Existing administrator activation controls (music switches and the MP4 switch) reused unchanged; their labels now exist in all six languages (previously RU/EN).
- [x] Automatic compilation passed. No tests, audits, browser/device checks, provider calls or paid generations performed; no switch changed.
- [ ] Activation (owner): all four switches are off — processing new jobs, creating new compositions, customer music access, new MP4 jobs. They require a recent authenticated background callback (last one 6 Dec 2026; the managed schedule targets the unpublished site, or the separate Preview callback key must be used), a chosen and enabled main music generator with its key, R2/B2 settings, and the separately approved RunPod MP4 service with its endpoint and key. Until then customers can listen to library tracks but cannot attach music or receive an MP4.
- [x] Free library music now has its own switch (Order 72.3) and no longer depends on "customer music access".
- [ ] No staff action exists yet to resolve a video file in "needs review" (uncertain provider outcome); such an order stays fixed until then. After a definite failure and two failed retries the customer can still choose "No music" and receive the PNG; a paid song is not refunded automatically in that case.
- Changed files: new src/lib/music/card-delivery-copy.ts; src/components/greeting-card/CardMusicPanel.tsx; src/routes/create-card.tsx; src/lib/music/card-mp4.server.ts; src/components/admin/music/MusicActivationPanel.tsx and MusicTariffsPanel.tsx; src/lib/music/AGENTS.md; generated database types and migration 0193; roadmap.md.

# Order 72.1 — Photo compatibility and face detection

- [x] Reuse existing OpenAI-on-Replicate and Replicate adapters with exact-version, schema-mapped photo inputs. Preserve Runware and photo-free requests; never activate a model or drop requested references.
- [x] Derive photo parameter names, single/list form and model limits from existing cached provider metadata. Administrator photo limits are clamped on the server to the adapter limit; incomplete metadata blocks references, not ordinary requests.
- [x] Keep native FaceDetector and add the lightweight MIT-licensed pico cascade locally for browsers without it; optimize JPEGs first. Independent server JPEG decoding/counting never trusts the browser estimate.
- [x] Migration 0192: verified face count, SHA-256 and verification time; service-only order-locked verification checks aggregate photo/face limits and gates ready state. Re-check physical bytes/counts before photo dispatch; preserve previously accepted photos when an extra upload fails.
- [x] Update photo guidance in EN/RU/UK/PL/DE/FR. Preserve storage/cleanup, financial/attempt/first-free rules, music and all other products.
- [x] Automatic compilation passed; regression cases written but not run. No tests, audits, browser/device checks, provider API requests, paid generation or model activation performed.
- [ ] Owner-configured compatible routing is still required. OpenAI is supported through the project's existing Replicate adapter, not a new direct OpenAI connection. Its reference metadata is not currently saved; list-input schemas need documented item types/maxima via the owner's separately authorized metadata refresh. Unsupported or insufficiently described models remain photo-ineligible.
- [ ] Local and server detectors can miss tiny, rotated or obscured faces or report false positives. Server enforcement is of independently detected counts, not a guarantee of every human face. Native/fallback counts can differ and a server refusal keeps existing work. Actual Android/iOS/tablet/desktop behaviour and provider acceptance are unverified by request.
- Technical scope: shared fixed detector/model, bounded 1024px JPEG decoding and 640px scan; existing maximum configurable 8 photos/50 detected faces, default 5/5. New files: face-count.ts, photo-reference.ts/.test.ts, photo-capabilities.server.ts, photo-verification.server.ts, detector asset pointer and public license. Changed: local-photo.ts, photo-settings.ts, photos.server.ts/.functions.ts, card-image.server.ts, existing Replicate adapters, generator catalog/settings, CardPhotosPanel.tsx, CardPhotoModelControls.tsx, photos-i18n.ts, Create Card photo-error messages and generated database types.

# Order 72 — Personalized Create Card

- [x] Add private order-owned photographs, local face counting and EN/RU/UK/PL/DE/FR guidance. Unknown counts are blocked; failed uploads preserve existing work.
- [x] Extend existing generator settings with references, photograph/face maxima (default 5/5) and photo-free generation; keep routing, attempt identities, prices and activation unchanged.
- [x] Reuse library/instrumental/song selection, tariffs and PNG/static-MP4 delivery. First-free orders have library-only choices and server/database guards against paid song/music generation.
- [x] Include photographs in storage_file_refs and existing card_order_media inventory, original order deadlines, exact R2/B2 cleanup and backup fences. No cleanup switches or schedules changed.
- [x] Automatic compilation passed. Policy regression cases added but not run. No tests, audits, browser/device checks, provider execution, generation, file deletions or payment activation performed.
- [x] Photo routing and detector completion continued in Order 72.1 below; owner activation remains separate.
- [x] Independent server counting and a local fallback added in Order 72.1. Accuracy, device coverage and resemblance remain unverified.
- [ ] Customer music generation/dispatch and MP4 delivery are currently switched off in the existing settings. Library selection for final audio cards remains gated by delivery readiness; activation requires separate owner authorization and existing readiness prerequisites.
- Technical limits: 8 reference photographs / 50 faces maximum configurable in this existing adapter; original uploads up to 10 MB, optimized JPEG uploads up to 4 MB. Incomplete/removed photos stay private until the same order's verified cleanup; unfinished orders have no countdown.

# Order 71.4.2 — Remove Photo Limit

- [x] Remove the numerical photo cap exclusively from the free editor model and Add Photo button; keep the current-photo count without a maximum.
- [x] Remove four-photo interface references in EN/RU/UK/PL/DE/FR and add a localized photo/resource warning that leaves the existing composition untouched.
- [x] Prepare photos sequentially in the browser before committing: reuse existing proportional JPEG optimization; preserve transparency for other images with proportional PNG resizing. Retain only copies with a maximum 2048px edge, never upscale.
- [x] Check estimated image/temporary bytes against a device-aware memory budget and available heap information where supported. Failed preparation never replaces existing assets or changes history. Release source URLs and images; keep undo/redo assets until their history is discarded.
- [x] Update existing model regression cases for unrestricted photo quantity (not run). No other product, design, storage, server or database change.
- Changed files: src/components/card-editor/CardEditor.tsx; src/lib/card-editor/model.ts, model.test.ts, i18n.ts, AGENTS.md; new src/lib/card-editor/photo.ts; roadmap.md.
- Limitations: memory estimates cannot guarantee protection against browser/OS termination; very large source decoding can still exceed device resources. Runtime behavior remains unverified. No tests, audits, browser checks, provider calls or paid generations performed.

# Order 71.4.1 — Editable Card Editor Usability and Safe Cleanup

- [x] Compact cream/gold template introduction: free creation, personal photos, greeting text, and three steps; EN/RU/UK/PL/DE/FR.
- [x] Larger gold Download Card / Share Card buttons with full visible labels in a non-scrolling editor header, plus the device-only temporary-editing explanation. Existing authorization, modes, composition, sharing fallback and continued editing remain unchanged.
- [x] Contextual Delete Text / Delete Photo labels; no deletion-mechanism or layer/tool changes. Existing leave confirmation retained. Temporary URLs (including pending photo decoding) and prepared files released on departure; late asynchronous results do not retain new editing resources.
- [x] Unused template images and thumbnails use the existing verified engine as template_file. One exact retirement key per row, original template-folder scope, recorded deadlines, active/draft/hidden template and cross-platform references, matching verified R2/B2 replacement hashes, atomic backup freeze and rechecks before deletion/finalization. Completion requires independent R2+B2 absence including all exact B2 versions. No new engine, scheduler, customer upload or AI-marking rule.
- [x] Cleanup Journal accepts and labels editable-template files in six languages; existing read-only history, filters, paging, access rules and object/attempt records reused. Opening the journal runs nothing.
- [x] Database: 0189_editable_template_verified_cleanup adds service-only disabled configuration, reference/due indexes and the journal entity type; 0190_editable_template_backup_fence adds a service-only backup fence and a guard against reattaching retired files undergoing deletion. Schema and disabled switch confirmed by read-only query. Existing retirement timestamps/deadlines, template content and storage files untouched.
- [x] Changed files: src/routes/catalog.create-your-own.index.tsx; src/components/card-editor/CardEditor.tsx and LayerPanel.tsx; src/lib/card-editor/i18n.ts and AGENTS.md; src/lib/cleanup/engine.ts, rights.ts, cleanup.server.ts, AGENTS.md, new template-files.server.ts and template-files.test.ts; src/lib/admin/cleanup-monitor.functions.ts; src/components/admin/platform-settings/CleanupMonitorCard.tsx; generated database types/migrations; roadmap.md.
- [ ] Requires separate owner authorization: enabling editable-template cleanup and establishing its retention/deadlines. It remains off with no application activation control. No deletion has run; the journal will show actual operations only after an authorized run, not fabricated completion entries.
- Not performed by request: tests (focused safety tests written, not run), audits, browser/device checks, provider calls, paid generations or storage deletions. Automatic compilation feedback only; visual placement, delivery and physical cleanup remain unverified.

# Order 71.3 — Catalog Download, Sharing and Advertisement Modes

- [x] Free catalog preview prepares a lossless PNG at the background’s original dimensions, with localized greeting, shared text layout, font, rotation, alignment, shadow and overlay. Download and system sharing use the same prepared finished file; no image link substitutes for file sharing.
- [x] Catalog Overview includes one compact Super Admin-only selector: Without advertising (confirmed initial value), With advertising, Disabled. Same durable setting applies to preview and future published production; no preview-only override. Version-fenced saves and mode-change activity records commit together; six-language labels and activity name.
- [x] Both actions re-read current mode and their own individual card permission on the server. Published visibility and same-card background are checked before signing media. No client advertisement claims accepted; With advertising holds all delivery until a real verified provider integration exists. Disabled retains browsing and previews, with delivery buttons unavailable.
- [x] Preparation is cancelled on preview departure/language change; a prepared image is rejected if source identity, greeting or text design changes. Central AI release check is reused without starting provider processing. A source with active provenance/marking cannot be treated as a verified composed export; it is held until a verified final-composition path is available.
- [x] Database: 0185_catalog_delivery_modes (one protected settings table, initial row, atomic Super Admin save/audit function and service-only card delivery permission function); 0186_catalog_delivery_policy_read (same access, once-per-request role evaluation). Initial Without advertising verified by a read. No catalog card, price, wallet, file or storage rule changed.
- [x] Changed files: src/components/card/CardLightbox.tsx, PublicCardText.tsx; src/components/catalog/CatalogGrid.tsx; src/components/admin/catalog-mgmt/OverviewPage.tsx and new CatalogDeliveryPanel.tsx; src/components/admin/activity-log/action-names.ts; src/lib/content-marking/release.functions.ts and new catalog-delivery.test.ts; new src/lib/catalog/finished-image.ts and delivery-i18n.ts; generated database types and migrations; roadmap.md.
- Limitations: no advertising provider or completion verifier is connected, so With advertising intentionally blocks. Sources requiring or carrying active markings are conservatively held pending verified composition; no worker or storage-write pipeline was added. Browser canvas/font support and cross-origin media access are required; original-resolution large images depend on device memory. System sharing destinations (including WhatsApp/Telegram) depend on device/browser support and installed apps; server reauthorization may affect gesture availability in strict browsers. A public preview is still viewable/capturable; delivery gating is not DRM. Runtime appearance, downloads and sharing remain unverified.
- Not performed by request: tests (regression tests written only), audits, browser/device checks, provider calls, paid generations or advertising connections. Automatic compilation feedback only.

# Order 71.2 — Optimize Public Catalog Loading

- [x] The public catalog no longer downloads every published card. The server returns pages of 48 in the existing display order (display order, newest first, ID as tie-breaker); the next page is requested as the visitor scrolls near the end.
- [x] Category and search are applied in the database to the whole published catalog before the page is cut. The twelve public categories, individual occasion/classification links, hidden-occasion rules and search by card name, title, greeting text and localized occasion name (EN/RU/UK/PL/DE/FR) are kept.
- [x] The grid uses a background's recorded genuine lightweight thumbnail when one exists; the full image address is used only by the enlarged preview. Nothing is resized or generated during browsing (the former on-the-fly resize request for legacy storage was removed).
- [x] One request at a time: no observer while a page is loading or after a failure, a running request is never restarted, search text settles for 0.3 s, superseded requests are cancelled, every category/search keeps its own pages so late answers cannot replace current results, and cards are de-duplicated by ID. Continuation uses the last card's position, so catalog edits during browsing do not repeat or skip earlier cards.
- [x] Appearance, responsive grid, category buttons, previews and languages unchanged. Added localized "could not load / try again" and "loading" lines for pages.
- [x] Database: 0184 adds two read-only, server-only functions (public_catalog_page, catalog_public_slug). No table, index, row or file changed; existing list-order indexes reused.
- [x] Changed files: src/lib/public-catalog.functions.ts, src/lib/catalog/usePublicCards.ts, src/lib/catalog/group-i18n.ts, src/components/catalog/CatalogGrid.tsx, src/routes/catalog.index.tsx, src/routes/catalog.$category.tsx; new src/lib/catalog/card-pages.ts (+ unrun test). Removed the browser-side filter src/lib/catalog/filter-cards.ts and its test, replaced by the database rules.
- Limitations: no catalog background has a prepared thumbnail yet (0 of 8), so tiles still show the original image until thumbnails are prepared in Background Library; image addresses stay valid for one hour as before; text search scans the published catalog without a dedicated search index (3 published cards today); localized-occasion search now uses only a card's own occasions, not similarly named themes; a card with no translation in the visitor's language is searched in any of its languages.
- Not performed by request: tests, audits, browser checks, provider calls or paid generations. Automatic compilation only; runtime behavior is unverified.

# Order 71.1.1 — Reliable Catalog Saving and Lightweight Thumbnails

- [x] Card saves commit classifications, translations and text designs atomically. Taxonomy edits/reorder and shallow bulk updates are transactional. Errors propagate; success waits for confirmation; failed forms and selections remain available. Stable new-record IDs support retry and pending action guards block repeat submissions.
- [x] Edit, create, duplicate, publication, review, bulk, taxonomy and upload-removal handlers await their operations. Taxonomy edits use local drafts with explicit Save. Confirm dialogs await completion. Loading, success and error feedback is available in EN/RU/UK/PL/DE/FR.
- [x] New uploads/replacements prepare proportional WebP thumbnails (longest side at most 400px, at most 200KiB; no upscaling). Original and thumbnail references switch together only after preparation. Original files stay unchanged. Upload registration is idempotent per immutable key; an uploaded thumbnail is not rewritten on retry.
- [x] Background Library has a Super Admin-only manual operation for at most five original assets per click, sequentially, with progress. Durable token-fenced source leases prevent duplicate work; valid existing thumbnails are reused and preserved; failed leases release for retry, or expire after ten minutes if the page/request disappears. No automatic historical processing or schedule.
- [x] Administrative lists accept only distinct lightweight thumbnail assets, never original aliases or full-resolution fallback. Detail editors still load originals on request. Existing pagination, search/filters, public catalog, permissions and categories remain unchanged.
- [x] New files reuse existing immutable system/catalog R2 uploads, SHA-256 primary verification and durable B2 backup queue. No file deletion or cleanup activation. B2 protection still depends on the existing worker recording its verified backup; queueing alone is not a verified second copy.
- [x] Database: 0180–0183 add catalog_thumbnail_jobs (service-only leases; indexed thumbnail reference) and seven authorized/privileged functions for atomic card saves, taxonomy saves/reorder, bulk updates, thumbnail claim/finish/missing-selection/reuse. Existing thumbnail asset fields reused; no copied catalog registry or changed historical catalog rows.
- [x] Changed existing files: store.tsx, repo.ts, page-repo.ts, types.ts; AddBackgroundPage, CreateCardVariantPage, CardVariantsPage, BackgroundLibraryPage, TaxonomyPage, MissingTranslationsPage, UploadCardsPage and shared.tsx; site-media.functions.ts; src/lib/admin/AGENTS.md and roadmap.md. New files: CatalogThumbnailPanel; operation-i18n, useCatalogAction and thumbnail helpers/functions/server/rules plus a focused unrun rules test. Generated database types and migration metadata updated by the platform.
- Limitations: resizing depends on browser ImageBitmap/canvas/WebP support, stays on the open administration page and retains the existing 10MiB catalog source limit, with a 40-million-pixel decode guard. A failed item stops the manual batch; earlier successes remain recorded and visible in progress. Pending pre-existing leases may need to expire before retry. Ordinary UI bulk actions use the atomic shallow path; non-shallow programmatic multi-card edits remain sequential with failures reported, not falsely successful.
- Not performed by request: thumbnail processing, tests, audits, browser/device checks, provider calls, external connections or paid generation. Automatic compilation passed; actual resizing, storage writes and UI behavior remain unverified.

# Order 71.1 — Optimize Catalog Administration

- [x] Backgrounds, variants, Published, Draft/Review, Hidden/Archived and Missing Translations now use server-side pages of 20 with an exact matching total and previous/next navigation. Search, filters and sorting run before pagination over the complete authorized collection; six-language titles and keywords are searched.
- [x] Existing occasion, recipient, style, mood, orientation, status, translation and badge filters are preserved; filter/search/order selections stay in the URL across page navigation. Newest/oldest/name sorting plus variant display order; database ID breaks ties.
- [x] Overview totals, language completeness, occasion/recipient distributions, unused backgrounds and most-reused counts are database aggregates. Recent previews are six records and reused backgrounds are four. Taxonomy usage counts cover all references; unknown counts are not shown as zero. Fresh complete-database checks precede deletion, with existing foreign-key protection retained.
- [x] Only current-page thumbnails and scoped related rows are read; detail editors and duplication load the selected complete record, preserving categories/tags/themes/seasons, translations and text designs. The background picker also has 20-record server pages and loads the original only after selection. Scoped reads continue below the API row cap; failed related reads are not silently accepted.
- [x] Existing upload, replacement registration, R2/B2 storage and integrity mechanisms retained; no customer file operation, no public catalog change, no reassigned card or modified publication setting. Catalog access remains through staff_section for Admin/Super Admin/individually authorized Editors.
- [x] Database: 0178–0179 add five read-only authorized/helper functions and three missing list-order indexes; existing status and background-reference indexes reused. No duplicate table or catalog system; no catalog row changed.
- [x] Main changed files: store.tsx, repo.ts, types.ts, admin.catalog.tsx, BackgroundLibraryPage.tsx, CardVariantsPage.tsx, MissingTranslationsPage.tsx, OverviewPage.tsx, CreateCardVariantPage.tsx, TaxonomyPage.tsx and the background list index route (the existing URL stays the same while detail routes render independently); new paging/page-repo/read-rows/list-state/list-i18n/variant-patch helpers and ListPagination. Single and bulk shallow fields share one mapping.
- Limitations: original R2 files without a recorded thumbnail use a neutral list preview rather than downloading an original automatically; the save/bulk success-feedback repair was subsequently authorized in Order 71.1.1 and is recorded above.
- Not performed by request: tests (focused rules written, not run), audits, browser checks, provider calls, paid generations or performance benchmarks. Runtime behavior remains unverified.

# Order 71 — Simplify Catalog Structure

- [x] Public catalog: All plus twelve main groups in the requested order, localized in EN/RU/UK/PL/DE/FR; one click shows included published occasions with no submenus. Existing card grid, previews and pagination kept.
- [x] Localized individual occasion search and existing individual occasion URLs preserved. Group membership uses occasions, not similarly named visual themes.
- [x] Catalog → Taxonomy: Super Admin edits public group names, included occasions, visibility and order with explicit saves; catalog-only occasion visibility and recovery; permission checks and action history in the database.
- [x] Existing category/occasion records, translations, card associations, publication and storage untouched. New public group records reuse catalog_categories and catalog_category_translations; membership junction, catalog-only flags and guarded functions added (0176–0177). Twelve groups and 48 links saved.
- [x] Everyday Greetings keeps its fourteen existing entries; Welcome is hidden and recoverable. Its former generic Congratulations destination is retained upon restoration; a separate hidden Welcome taxonomy entry allows future specific classification. No existing card was reassigned.
- [x] Default taxonomy initialization is now read-only and cannot recreate or reactivate hidden entries. The global Events menu is unchanged.
- [x] Confirmed unused demonstration files deleted: src/components/admin/catalog/CatalogPage.tsx, src/components/admin/catalog/i18n.ts, src/lib/admin/catalog.ts (exclusive data and translations included).
- Not performed by request: tests (focused filter tests written, not run), audits, browser checks, provider calls or generations. Runtime behavior remains unverified. Existing catalog loading/pagination limits are unchanged; no external service or customer file operation.

# Order 70 — Improve Administrator Activity Log

- [x] Server-side pages of 20 records, newest first with stable order, total of matching records and page navigation; the 300-record limit is gone and the history is never loaded whole into the browser.
- [x] Database search and filters over the whole authorized history: employee (name, email or User ID), action type, administration section, affected Customer ID, date range.
- [x] Compact table (date and time, employee, action, affected customer, section); previous and new values load only when a record is opened; loading, empty and error states.
- [x] Access: Admin and Super Admin unchanged; an Editor only with the Activity Log grant and never financial records (list, search, totals, action filter, details, direct database requests); money values inside other records hidden for Editors. Recorded history is append-only.
- [x] Readable action and section names in EN, RU, UK, PL, DE, FR; technical identifiers stay the stored values.
- [x] Database (migration 0175): three read-only journal requests, three search indexes, direct table reading limited to Admin and Super Admin, protection against changing or deleting history. No new table, no second permission system, no record changed.
- Not performed by request: tests (written, not run), audits, browser checks, test accounts. There are no Editor accounts yet, so nothing was tried with a real Editor.

# Order 69.3 — Administrator and Editor access permissions

- [x] An Editor now opens only administration sections granted individually by the Super Admin (existing staff permissions table, no second system): Catalog, Homepage showcase, Studio promos, Memory Book, customer drafts, deleted cards, activity log, voice settings, music, notifications, generator incidents. Menu entries (shared list and Generator Incidents), direct addresses (localized "Access denied"), server actions and database rules all follow the grant.
- [x] Never available to Editors: Overview, prices, customers, credits, platform settings, finance, deleted video drafts. Sections with their own individual permissions (Live Cards, Video greetings, ticker, design studio, gift cards, calendar, AI marking, support, accounting, generators) keep them.
- [x] Super Admin grants and revokes in Platform Settings → Editor access; each change is recorded in the action history, applies to the Editor's next request, and cannot be made for one's own account. The permissions table is not reachable from the browser.
- [x] Database (migration 0174): section check `staff_section`; 111 access rules and 4 administrative actions switched from "any Editor" to the section grant or to Admin / Super Admin only; obsolete Editor allowance on credit purchase orders removed; restrictive financial rules of migration 0093 and the rules on credit transactions, balances and payment records untouched.
- Not performed by request: tests (written, not run), audits, browser checks, test accounts. There are no Editor or Admin accounts yet, so nothing was tried with a real Editor.

# Order 69.2 — Synchronize customer credit balance

- [x] Video greeting payment step: the figure shown, the "enough credits" check, the balance after payment and the Pay button all read the one shared combined balance; the separate local balance copies were removed; no payment can be confirmed while the current balance is unknown. Server checks and duplicate-charge protection untouched.
- [x] The shared balance is kept per signed-in account and cleared on sign-out or account switch; a late answer from an earlier session is discarded. The credit history list on the Credits page is kept per account too.
- [x] The shared balance now refreshes after Memory Book charges (storage, page improvement and its package, design, music), Create Card and product music charges and refunds, and when a reward notice appears; Gift Card redemption and the other products already refreshed it.
- Not performed by request: tests, audits, browser checks, provider calls, paid generations. No database change.

# Order 69.1 — Unify credit spending and refund logic

- [x] Combined purchased + bonus balance (purchased first) now accepted by: Greeting Card attempt packages, Create Card music, product music (Create Card, Live Cards, Memory Book), Live Card attempt packages, Live Card animations and their retry, PVG scene packages and PVG films. Memory Books, Gift Cards, donations, Greeting Calendar and storage already did and were not changed.
- [x] Each charge records the exact amount per category (linked history rows); wallets can never go negative; existing locks and idempotency keys kept.
- [x] Refunds return the recorded amounts to their original categories: Live Card animation, music, PVG film, Memory Book music. Eligibility unchanged; once per charge; never more than charged.
- [x] Pages and server pre-checks for Live Cards and PVG compare prices with the combined balance; music administration shows whole charge and refund amounts.
- [ ] Not changed (no recorded split to rely on): refunds of old directly charged Memory Book page improvements (3 old records) and PVG films charged before charges were recorded keep their earlier rule.
- Not performed by request: tests, audits, browser checks, provider calls, paid generations. No charge or refund was executed.

# Order 69 — Finalize credit purchase rules

- [x] First-purchase bonus removed permanently: confirming a paid purchase adds only the purchased credits; the database refuses any bonus on a purchase order; the bonus message (six languages), constant and eligibility function are deleted. Historical transactions and balances untouched.
- [x] Memory Book credit purchase: 10–1,000 credits in steps of 1 with the same −1/+1 control as `/credits` (one shared component), price shown immediately; packages and tariffs unchanged.
- [x] One set of purchase rules for pages and server (`src/lib/credits/purchase-rules.ts`): whole 10–1,000 credits, EUR, exactly 50 cents per credit; the database enforces the same on every order.
- [x] Orders cannot be altered; only a waiting order can be paid, failed or cancelled; a failed or cancelled order can never be confirmed; a paid order is credited once; one provider payment fits one order.
- [ ] Waits for the owner: connecting and authorizing a payment provider. Payments stay disabled; nothing is credited.
- Not performed by request: tests (a rule test was written, not run), audits, browser checks, provider calls, paid generations.

# Order 68 — Remove obsolete Admin Promotions and demonstration economy modules

- [x] Remove `/admin/promotions`, its navigation entry and six-language navigation label.
- [x] Delete the dedicated Promotions page, exclusive six-language translations, demonstration data and helpers; remove the now-unused Economy provider/module and Credit Packages module.
- [x] Preserve Studio Promos and its administration, manual rewards and history, First Free Greeting, Gift Cards, credit balances/purchases/transactions, historical classifications and accounting, the €0.50 rate, tariffs, Provider Finance and Accounting.
- [x] Create no replacement section and change no database records, financial logic or unrelated functionality.
- Not performed by request: tests, audits, browser checks, database changes, provider calls or paid generations.

# Order 67.1 — Remove obsolete subscription pricing page

- [x] Replace the old Free, Premium and Business `/pricing` page with a permanent redirect to `/credits`.
- [x] Point the footer directly to `/credits` with the existing six-language “Buy credits” labels; list `/credits` instead of `/pricing` in the sitemap.
- [x] Remove only translations exclusive to the subscription page; preserve shared modules and the existing hero destination option.
- [x] Leave the approved credit purchase design, €0.50 rate, five fixed options, 10–1,000 slider, Gift Cards, balances, transactions, tariffs and administration unchanged; no payments or subscriptions introduced.
- Not performed by request: tests, audits, browser checks, database changes, provider calls or paid generations.

# Order 67 — Remove obsolete Admin Economy

- [x] Remove the Economy navigation entry and its six-language label.
- [x] Delete the `/admin/economy` route and its self-contained demonstration page; remove translations used only by that page.
- [x] Preserve EconomyProvider, useEconomy and the shared economy module required by Promotions; leave credits, Gift Cards, tariffs, Provider Finance, Accounting, rewards and customer pages unchanged.
- Not performed by request: tests, audits, browser checks, provider calls, paid generations or database changes.

# Order 66.3.5 — Showcase file cleanup administration

- [x] Compact Super Admin panel in Storage Management → Storage & Cleanup: unused Showcase files with kind, size, retirement date, scheduled deletion date, protection and cleanup status; pages of 20.
- [x] Existing switch plus a retention period in days; the switch cannot be on without a period; turning on asks for confirmation; changes recorded in the administrator action history together with the save.
- [x] Scheduled dates follow the original retirement date and are recalculated when the period changes; the existing daily verified cleanup picks files up only while the switch is on.
- [ ] Waits for the owner: setting a retention period and turning the switch on. Cleanup is off, no period is set, nothing was deleted.
- Not performed by request: tests, audits, browser checks, provider calls, deletions, new schedulers.

# Order 66.3.4 — Showcase video covers and safe file cleanup

- [x] Optional cover image for video demonstrations: Super Admin upload, preview, replace, remove through the existing R2/B2 upload path; public Showcase shows it whole with a centered play icon; full video loads only in the opened preview; placeholder kept without a cover.
- [x] Unused Showcase media and covers recorded on replacement, removal and work deletion; joined to the existing verified cleanup and Cleanup Journal as "Showcase file"; protected while used by active works, drafts or other sections, and until the replacement has verified copies.
- [ ] Not covered: files replaced before this order were never recorded and stay untouched.
- Not performed by request: tests, audits, browser checks, provider calls, paid generations, file deletions.

# Order 66.3.3 — Showcase media display and playback

- [x] Fit complete media without cropping or distortion on neutral light-beige surfaces; keep work actions outside media space and preserve product destinations and hidden empty categories.
- [x] Allow Greeting Cards MP4/WebM in the shared category validation and upload selector; reuse existing site-media upload and server attachment functions.
- [x] Reuse WorkPreview and native unmuted controls with interaction-only playback, exclusive previews, source release on close/unmount and fresh playback on reopening.
- [x] Preserve existing six-language labels, translation, works, publication, storage, backup and deletion rules.
- Required isolated format regression check: Greeting Cards retain images, accept MP4/WebM and reject audio-only files. No audits, browser/device checks, provider calls or paid generations. Playback, uploads and layout remain unverified at runtime; codec support depends on the visitor's browser, with no conversion or separate video covers.

# Order 66.3.2 — Compact Showcase administration and explicit translation

- [x] Compact existing works into rows with thumbnails, title and publication status; open detailed fields only on Edit and retain preview/publication/removal actions.
- [x] Replace six visible title fields with one source title and six-language selector defaulting to the administration language; collapse manual translations.
- [x] Reuse catalog translation routing behind Super Admin authorization, explicit clicks, in-flight request protection and individual failed-language retries; never overwrite nonempty translations or automatically retry provider requests.
- [x] Reuse existing draft save, preview, media handling and 20-work pagination; preserve public Showcase, storage and publication rules.
- Not performed by request: tests, audits, browser checks, additional verification, provider calls or paid generations. Translation runtime remains unverified.

# Order 66.3 — Showcase content management

- [x] Dedicated Super Admin Showcase Works section: four categories, media uploads/replacements, six-language titles, previews, publication/hiding, display order and confirmed removal.
- [x] Replace public static examples with published records; omit empty categories; retain View/Create actions with direct existing product destinations and fetch full videos only in previews.
- [x] Record customer permission evidence, timestamp and administrator; server authorization and publication guard keep incomplete works hidden.
- [x] Reuse site-media R2 signed uploads, integrity registration and durable B2 backup/retry queue; immutable replacement keys retain previous files on failure.
- [x] Preserve homepage/three hero images, charity, Gift Cards, credits and creation logic.
- Limitation: deletion removes the demonstration from active/public lists but retains stored originals and B2 copies; no physical cleanup introduced. Animated WebP must actually contain animation supplied by the administrator; no transcoding or generated video posters.
- Not performed by request: tests, audits, browser/device checks, extra verification, provider execution or paid generation. No demonstration materials supplied or seeded.

# Order 66.2.1 — Equal compact homepage promotional blocks

- [x] Place First Free Greeting and JOY Charity Box in an equal-column, stretched desktop row with aligned edges; stack on mobile.
- [x] Share compact cream/champagne background, gold border, radius, spacing, typography and buttons; charity icon left, text right and donation button below text.
- [x] Retain all six-language content, real collection counter/progress, reports link, existing greeting destination, donation flow and administrative settings; leave dashboard charity presentation unchanged.
- Not performed by request: tests, audits, browser/device checks, additional verification, data changes or paid generations. Visual proportions remain unverified.

# Order 66.2 — Homepage refinement and official branding

- [x] Reuse the unchanged official PJ logo in shared header/footer; retain its existing matching favicon.
- [x] Update desktop/mobile navigation order; remove only main-navigation Live Cards/Create Gift, retaining pages and account access.
- [x] Preserve hero design/slogan and managed overlapping images; Create Gift to /studio, first-free-card copy/Get to /create-card; move one unchanged CharityBox below images.
- [x] Compact light-beige sections: existing showcase, Choose/Create/Give, reminder-only calendar with existing link, footer; remove individual-order promotion.
- [x] Localize modified copy in six languages; preserve Gift Cards, credits, calendar, charity, finances, data and all administrative management.
- Not performed by request: tests, audits, browser/device checks, database changes, provider calls or paid generations.

# Order 66.1 — Unified customer credit balance and quantity controls

- [x] Show the existing combined wallet total without customer-visible purchased/bonus classification across customer balance displays; preserve internal wallets, spending checks, transaction history and administrator reporting.
- [x] Place the unified /credits balance below the heading and above the purchase options.
- [x] Add localized minus/plus buttons for one-credit changes, disabled at 10/1,000, using the existing selected quantity and live €0.50 calculation.
- [x] Preserve cream-and-gold styling, fixed packages, Gift Card, Memory Book slider and disabled payments.
- Not performed by request: tests, audits, browser/device checks, database changes, provider connections or paid generation.

# Order 66 — Redesign the customer credit purchase page

- [x] Add the five fixed options at the permanent €0.50-per-credit rate: 10/€5, 20/€10, 50/€25, 100/€50 and 500/€250.
- [x] Keep `GiftCardProduct` unchanged in the upper-left position, with the 10-credit option beside it and four options below.
- [x] Reuse the shared Slider for whole-credit custom quantities from 10 to 1,000 in steps of 1, with live quantity and EUR total.
- [x] Use one disabled purchase-button interface for fixed and custom selections; no payment, credit grant, discounts, bonuses, badges or Coming Soon labels.
- [x] Add six-language labels and payment-unavailable explanations; preserve balances, transactions, accounting, tariffs and Gift Card administration.
- [x] Apply the supplied approved cream-and-gold mockup: official unchanged logo, gold-bordered purchase cards, metallic prices and buttons, decorative ribbons and compact custom-selection layout; preserve the actual independently managed Gift Card instead of the mockup placeholder.
- [x] Add the matching padded-square favicon; retain the 10–1,000 range required by the order rather than the mockup’s 500 endpoint.
- Limitation: the actual Gift Card controls and tile height are preserved, so the upper row differs from the placeholder artwork. No browser or device checks are authorized.
- [x] Automatic compilation passed; no tests, audits, Preview checks, database changes, payment-provider connections, provider calls or paid generations performed.

# Order 65 — Remove obsolete Admin Credit Packages

- [x] Remove the admin navigation entry and its six-language navigation label.
- [x] Delete the `/admin/credit-packages` route, dedicated page component and page translations; regenerate the route tree automatically.
- [x] Preserve `src/lib/admin/credit-packages.ts` because Promotions still uses `DEFAULT_PACKAGES`, `COUNTRY_OPTIONS` and `LANGUAGE_CODES`.
- [x] Leave customer credit purchases, Gift Cards, wallets, balances, transactions, purchase records, accounting, Promotions, Economy, manual rewards, tariffs and database behavior unchanged.
- [x] Automatic compilation passed; no tests, audits, Preview checks, database changes, payment-provider connections or provider calls performed.

# Order 64 — Cleanup journal filter behavior

- [x] Apply status, product, trigger, test and valid UTC-date selections immediately; keep Apply for UUID searches and reset to page 1.
- [x] Preserve every filter in the URL across pagination and Refresh.
- [x] Make the combined status mean IN_PROGRESS or RETRY_REQUIRED only; keep Pending and administrator review separate.
- [x] Add six-language no-match, UUID-validation and date-range messages.
- [x] Automatic compilation passed; no tests, Preview checks, database operations, cleanup execution, generator runs or provider calls performed.

# Order 63 — Cleanup journal direct problem navigation

- [x] Make failed, unverified and administrator-review statuses open details and focus the first problematic file.
- [x] Explain file problems in six languages and show the existing IDs, file name, provider/bucket, verification, error, last attempt and history.
- [x] Reuse User Files with owner/entity and product prefilled only for non-ambiguous records; explain when no reliable link is available.
- [x] Preserve read-only behavior, filters, 20-operation server pages, test handling, statistics and cleanup records.
- [x] Automatic compilation passed; no tests, Preview checks, database operations, cleanup execution, generator runs or provider calls performed.

# Order 62 — Cleanup journal pages, filters and localization

- [x] Request only the selected 20-operation page, ordered by creation date and ID, with exact matching counts.
- [x] Add server-side UUID search, status/review, product, trigger, UTC date filters and opt-in test history; exclude tests from real statistics.
- [x] Replace the truncated summary with exact real-operation counts; localize visible controls, known errors and retention presentation in six languages.
- [x] Automatic compilation passed; no tests, Preview checks, live database queries, cleanup execution or provider calls performed.
- Limitation: whole-history file-counter sums need a database aggregate; no migration authorized. Per-operation counters remain; no estimated file totals shown.

# Order 61 — Simplify Storage Cleanup Journal

- [x] Show the existing cleanup monitor only inside Storage Management → Storage & Cleanup.
- [x] Use compact operation rows with status, product, trigger, date and short result; expand for existing operation/file details.
- [x] Preserve read-only cleanup statistics, retention information, records, permissions and six-language support.
- [x] Automatic compilation passed; no database operations, cleanup execution, tests, Preview checks, generator runs or provider calls performed.
- Pages, filters and real-operation counts: Order 62 above. Full-history file sums and direct file navigation remain deferred.

# Order 51 — Remove obsolete demo Admin Orders

- [x] Remove only the demo menu entry, route, page and exclusively used support modules/translations.
- [x] Preserve global search, other menu ordering/permissions, real product orders and shared statistics.
- [x] Automatic compilation passed; no tests, audits, live queries or Preview checks performed.

# Order 50.1 — Shared completed-order statistics

- [x] Share evidence-based completion classification across Overview and Customers, preserving Active Orders and rewards.
- [x] Add the six-language missing-account history note and report ambiguous evidence.
- [x] Read the automatic compilation result; no tests, live queries, audits or Preview checks authorized.
- Isolated regression cases were added but not run; live totals and display remain unverified pending separate owner approval.

# Order 49 — Include administrator accounts in Customers

- [x] Include every registered account and allow existing read-only staff details, preserving filters, pagination, order figures and server authorization.
- [x] Display compact effective-role labels in all six languages; leave reward-candidate staff exclusions unchanged.
- [x] All 16 isolated mocked checks and the automatic site check passed; no live queries or Preview checks.

# Order 47.1 — Overview counting correction

- [x] Correct genuine Create Card grouping and conservative completion evidence.
- [x] Count finished PVG projects independently of delivery; keep finalized Live Cards completed during later generation.
- [x] Preserve all other metrics and product records; report historical uncertainty without claiming verified live totals.
- No live queries, reconciliation, provider calls or Preview verification. Required isolated counting checks used invented records only; live corrected totals remain unverified.

# Order 41 — Customer reward candidates

- [x] Add a recommendation-only Super Admin page, real activity and completed-order evidence, separate credit activity, six languages.
- [x] Read the automatic error check; no tests, audits, Preview checks or external requests authorized.

# Accounting, stage 6 — Financial Overview and reports (2026-12-20, order 35.5)

Built, nothing exercised (no tests, audits, Preview checks, exports, imports, uploads, downloads, deletions or provider requests, by the owner's instruction).
- [x] Financial Overview page: income, refunds, fees, expenses, provider consumption (confirmed, stated, estimated apart), payments, top-ups, unpaid, charity transfers, result with its basis, totals in the reporting currency, comparison with the previous period
- [x] Weekly periods on every Accounting page
- [x] Provider figures of periods shorter than a month by days; monthly statements and totals that cover more are listed and left out
- [x] Reconciliation: exact, calculated, estimated and nearby balances told apart, with their real dates
- [x] Category and department of a provider account, from a chosen month on
- [x] Credit statistics from the wallet history; credits customers hold now
- [x] Charity: confirmed-part equivalent marked unavailable for partly confirmed collections; search of completed collections by number
- [x] Documented currency conversion per record (rate, date, source, converted amount, history)
- [x] Financial reports (ten kinds) with CSV, Excel and PDF export, single records on request, action history
- [x] Completeness indicators; documents of unpaid expenses and unreconciled provider months protected from deletion
- [ ] Not verified: none of this was run or opened; the tests were written and not run
- [ ] Needs the owner: the rights "Financial Overview" and "Export reports" granted to the people who should have them; categories and departments chosen for provider accounts
- [ ] Needs a press of "Update provider figures" and "Update credit figures" before day figures and credit statistics show
- [ ] Waits for the owner: authorization for tests, Preview checks and a first real export
- [ ] Later order: the Accounting AI assistant

# Accounting — final document management (2026-12-20, order 35.4.2)

Built, nothing exercised (no tests, audits, Preview checks, uploads, downloads, scans, backups, cancellations or deletions, by the owner's instruction).
- [x] Antivirus switch in Settings → General, off by default, Super Admin only; "Not scanned" with a warning; detected threats stay closed
- [x] Replacement follows the antivirus switch
- [x] Check of the stored file in resumable steps with saved progress
- [x] Reserve copy of accounting documents in resumable steps on the existing backup queue
- [x] Cancelling an unfinished upload with confirmation
- [x] Archive and restore; register views (active, archive, protected, eligible, unfinished deletions, deleted)
- [x] Retention rules per document kind (Settings → Document retention), Super Admin only
- [x] Protection against deletion, Super Admin only
- [x] Permanent deletion by the Super Admin only, with reason and the word DELETE, both storages confirmed apart
- [ ] Not verified: none of this was run or opened; the tests were written and not run
- [ ] Needs the owner: retention rules (until then nothing can be permanently deleted)
- [ ] Waits for the owner: authorization for tests, Preview checks and a first real upload

# Accounting — financial document improvements (2026-12-20, order 35.4.1)

Built, nothing exercised (no tests, audits, Preview checks, uploads, downloads, scans or deletions, by the owner's instruction).
- [x] No size limit of the site's own; optional owner limit in Settings
- [x] Upload in parts straight to the private working storage, with progress and resumption
- [x] Server-side check of the stored file (size, leading bytes, SHA-256) before "stored"; reserve copy through the existing queue
- [x] Security states and scanner interface; downloads closed until a scan has passed
- [x] Access follows the rights for every linked record, ended links included
- [x] Replacement with chosen links, reason and confirmation; links move after storage and security check
- [x] Whole document history in pages; picker with search, filters and pages
- [ ] Waits for the owner: an antivirus scanner (none is connected, so no document can be downloaded yet)
- [ ] Waits for the owner: confirmation that the working storage accepts part uploads from the site's address (not checked)
- [ ] Waits for the owner: authorization for tests, Preview checks and a first real upload

# Accounting, stage 5 — Financial Documents (2026-12-20, order 35.4)

Built, nothing exercised (no tests, audits, Preview checks, uploads, downloads or recoveries, by the owner's instruction).
- [x] Financial Documents page: one register, search and filters in the database, pages of 20, a document's details, storage state, links and history
- [x] Upload through the server: accepted types, size limit (Settings), content check, SHA-256, no second copy of the same file, safe retry
- [x] Private folder in the existing working and reserve storage; "fully protected" only when both copies are verified; repair of an unfinished step
- [x] Download of the original only with its own right, checked on each request and written to the history
- [x] Attaching to income records, expense records and payments, provider top-ups, provider months and statements, charity transfers; the document line under each record
- [x] Corrections of the description with a reason; replacement as a new linked document; links ended, never erased
- [x] Three new individual permissions (download, attach, correct); six languages; action history
- [ ] Not verified: none of this was run or opened; the tests were written and not run
- [ ] Needs the owner: the new rights granted to the people who should have them
- [ ] Later order: AI assistant

# Accounting, stage 4 — Charity Accounting and departments (2026-12-20, order 35.3)

Built, nothing exercised (no tests, audits, Preview checks, donations, bank transfers or document uploads, by the owner's instruction).
- [x] Charity Accounting page: donated credits and their recorded equivalents (state today and the chosen period), actual bank transfers, the difference between completed collections and transfers
- [x] Charity Donation Box read without copies: collections, donations of the period, confirmations, corrections
- [x] Actual bank transfers entered by hand: foundation, country, date, amount, currency, bank reference, purpose, parts per completed collection, linked confirmations, note, document reference
- [x] Completed collections with their confirmations and recorded money, page by page; corrected confirmations and affected transfers named
- [x] Corrections and cancellations of transfer entries by linked records; protection against entering a transfer twice
- [x] Departments: add, rename, deactivate, reactivate in Settings; optional choice for a manual expense; filter and breakdown in Expenses
- [x] One new individual permission (single charity transfer records); six languages; action history
- [ ] Not verified: none of this was run or opened
- [ ] Needs the owner: receiving foundations added in Settings as financial sources of the type "Charity"; departments added in Settings
- [ ] Later order: AI assistant

# Accounting, stage 3 — Expenses and Provider Finance (2026-12-20, order 35.2)

Built, nothing exercised (no tests, audits, Preview checks, provider requests, payments or top-ups, by the owner's instruction).
- [x] Expenses page: recorded expenses by category, money paid, unpaid amounts, payment fees, breakdowns, same periods as Income
- [x] Provider accounts read from Provider Finance without copies: top-ups, balances, provider figures, estimates
- [x] Monthly reconciliation per provider account; confirmation of actual expenses from a statement; corrections by linked records
- [x] Manual expenses with linked payments; payments for unpaid expenses; corrections and cancellations
- [x] Single records and provider top-ups on request, filtered and paged on the server
- [x] One new individual permission (single expense records); six languages; action history
- [ ] Not verified: none of this was run or opened
- [ ] Needs the owner: expense categories and payees created in Settings; provider figures appear after "Update provider figures" is pressed
- [ ] Waits for the owner: authorization for a schedule that updates provider figures by itself
- [ ] Later order: AI assistant

# Accounting, stage 2 — Income (2026-12-20, order 35.1)

Built, nothing exercised (no tests, audits, Preview checks, imports, payments or refunds, by the owner's instruction).
- [x] Income page: summary per currency, periods (today, yesterday, month, previous month, quarter, year, custom), breakdowns by period, source, category and transaction type
- [x] Period totals kept record by record; corrections never counted twice
- [x] Connections to confirmed credit purchases and the site's payment records; waiting list, bounded recording and bounded import of earlier payments, all locked off
- [x] Manual income with confirmation and double-submission protection; corrections and cancellations by linked records
- [x] Single records on request, filtered and paged on the server
- [x] Two new individual permissions (single records, corrections); six languages; action history
- [ ] Not verified: none of this was run or opened
- [ ] Waits for the owner: authorization to start automatic recording, to import earlier payments, and to create the schedule that records waiting events
- [ ] Not connected, nothing exists on the site: refunds, payment fees, payouts, subscription payments, advertising income
- [ ] Later order: AI assistant

# Accounting, stage 1 — foundation (2026-12-20, order 35)

Built, nothing exercised (no tests, audits, Preview checks, external requests or financial operations, by the owner's instruction).
- [x] Separate admin entry "Accounting" with a landing page of six subsections; five are named as not built, without figures or controls
- [x] Settings and Access: reporting currency, time zone, first month of the reporting year, categories (income, expense, general), financial sources, tax details, individual access
- [x] Access decided on the server: Super Admin always, anyone else only by an individual grant from the Super Admin; own frame for people without an admin role
- [x] Protected record model, period totals and the single record entry prepared; imports locked off
- [x] Six languages; changes written to the action history
- [ ] Not verified: none of this was run or opened
- [x] Income and aggregation: order 35.1 (above)
- [ ] Later order: AI assistant

# AI content marking, corrections (2026-12-19, order 32.1)

Built, switched off, nothing exercised (no tests, audits, verification builds, Preview checks or external requests, by the owner's instruction).
- [x] Memory Book: generated decoration (background, design, frame, ornament) no longer puts the AI icon on a cover or page by itself; a photo or film placed in the page still does when it needs it; the same in the page editor, the online book and the offline package
- [x] Icon colour: text measured line by line, decorations in their real shape, size and turn, video windows by the picture they show, films in more frames
- [x] Historical catalog pictures: an administrator's check restores the link to a generated card only by an identical stored file fingerprint
- [x] Calculation rates per marking engine and estimated costs, kept apart from reported and unknown costs
- [x] Admin Notifications page reads the real notification records
- [ ] Not verified: none of this was run; the rebuilt offline viewer was never opened
- [ ] Not covered: a generated page background that is a realistic depiction is treated as decoration (no record tells the two apart); the two catalog pictures imported in July can be linked only after an administrator runs the check
- [ ] Waits for the owner: worker hosting, signing certificate and trust list, permission to unlock processing, enforcement and scheduling

# AI content marking, final integration and activation readiness (2026-12-18, order 32)

Built, switched off, nothing exercised (no tests, audits, Preview or device checks, worker calls, external requests or paid operations, by the owner's instruction).
- [x] Saved icon appearance (variant, size, position, margin, transparency, colour) and stricter rules used by marking, previews, downloads, sharing and the offline book; read at the moment of use; finished files are not processed again
- [x] Lost-origin protection for catalog pictures copied from generated cards, generated library music, voice samples and edited decorations; an unknown source is recorded as uncertain
- [x] Icon colour from photos, decorations, text and film frames; one colour for a whole film; safe colour when analysis is unavailable
- [x] Expense warnings kept until acknowledged, sent once to each Admin and Super Admin through in-app notifications, shown in the admin header
- [x] Primary and backup engines: fallback reasons recorded; an outside operation without a clear answer is never repeated automatically
- [x] Review by a stricter rule can be confirmed by an administrator
- [x] Infrastructure readiness: worker, authentication, certificate, trust list, scheduler, what each switch still needs; worker self-report endpoint in the worker source
- [ ] Not verified: none of this was run; the rebuilt offline viewer was never opened; the worker source was never built
- [ ] Not covered: text and decoration sizes under the icon are estimates; estimated costs (no engine has a stored price); notifications by email
- [ ] Waits for the owner: worker hosting, signing certificate and trust list, permission to unlock processing, enforcement and scheduling

# AI Content Marking Management, administrative section (2026-12-18, order 31)

- [x] Separate admin section with a landing page and eight pages: statistics, monitoring, settings, engines, expenses, history with a record page, failures and queue, security and activation
- [x] Access decided on the server: Super Admin and Admins, Editors by one viewing permission; changes and expenses for Admins only
- [x] Saved, versioned and audited settings: icon appearance, stricter rules, primary and backup engines, warning thresholds, batch limits
- [x] Six languages
- [x] Done in order 32: the saved icon appearance and stricter rules are connected to the marking engines, previews and offline book
- [ ] Waits for the owner: worker hosting, signing certificate, permission to unlock processing, enforcement and scheduling

# Centralized AI content marking, final corrections (2026-12-18, order 30.3)

Built, switched off, nothing exercised (no tests, audits, Preview checks, worker calls or generated content, by the owner's instruction).
- [x] Offline book viewer rebuilt: one AI icon on each composed page that needs it; the icon on the package's opening page removed
- [x] Icon black or white from the picture really under it, in previews, recipient viewing and the offline package (colour saved with the package)
- [x] AI icon in the Memory Book page editor, from the same server decision, laid over the page only
- [x] Lost-origin protection for website design files and decorations (generated, or edited from generated ones)
- [x] Historical or new decided from the content's stored generation and creation records; customers' requests first, then new content, then approved historical batches; paid marking of historical files only inside a batch approved with a cost limit
- [ ] Not verified: the rebuilt offline viewer was never opened; it also carries every viewer change made since its last build in September
- [ ] Not covered: icon colour over a video window or a playing film; decorations and text lying over the icon; catalog pictures copied from generated cards, library music and voice samples in the lost-origin protection
- [x] Later order: the administrative marking section (order 31, below)
- [ ] Waits on the owner: worker hosting, signing certificate, authorization to switch processing, enforcement and scheduling on

# Centralized AI content marking, final integration (2026-12-18, order 30.2)

Built, switched off, nothing exercised (no tests, audits, worker calls or generated content, by the owner's instruction).
- [x] Memory Book: one AI icon per composed page in the book preview, recipient viewing and the ZIP; parts keep their technical markings without their own icon
- [x] A generator's work whose origin records were both lost is found through the product's own generation record, recorded again or held under enforcement
- [x] Three customer messages (preparing, delayed, failed) in six languages on card, Live Card, video greeting, Memory Book and gift card delivery
- [x] Gift card: the finished picture is saved on the server and released through the central check
- [x] Backlog of marking jobs: never taken automatically; batches approved by a full administrator with size, concurrency and cost limits
- [x] Done in order 30.3: offline book viewer rebuilt with one icon per page
- [ ] Not done: the administrative page for the backlog; a customer-started restart after a final failure
- [ ] Waits on the owner: worker hosting, signing certificate, authorization to switch processing, enforcement and scheduling on

# Centralized AI content marking, completion (2026-12-18, order 30.1)

Built, switched off, nothing exercised (no tests, audits, worker calls or generated content, by the owner's instruction).
- [x] Dashboard card download and share, catalog lightbox download and share, gift card picture: the server's file is handed out when marking is on
- [x] AI icon over previews in the card editor, the cards list, Live Cards and video greeting editors (only when marking is on)
- [x] Finished Memory Book: marking jobs for its completed files; viewing and ZIP use the completed file's marking
- [x] Marked copies in the unified file search and in every product cleanup, tied to their original file, owner and project
- [x] Failed origin recording kept, recovered and held under enforcement; earlier content and unknown uploads told apart
- [x] Background marking jobs with reuse of verified copies, bounded retries, history and recovery; scheduling locked off
- [x] Origin recorded for new ready-made designs, decorations, library music, voice samples, gift card artwork, website design files, catalog pictures
- [x] Done in order 30.2: icon in the Memory Book preview, customer messages for a held file
- [ ] Not covered: server-side drawing of the card text; administrative pages
- [ ] Waits on the owner: worker hosting, signing certificate, authorization to switch processing, enforcement and scheduling on

# Centralized AI content marking, stage 3 (2026-12-18, order 30)

Built, switched off, nothing exercised (no tests, audits, worker calls or generated content, by the owner's instruction).
- [x] Origin recorded from real server-side operations in Create Card, Live Cards, video greetings, Memory Book and generated music and voices
- [x] Release check on server-issued finished files: Create Card picture and film with music, recovered cards, finished Live Cards, video greeting download and finished list, Memory Book recipient viewing and ZIP
- [x] Marked copy kept as a separate file next to the original; large files go from storage to the worker by short-lived links
- [x] Done in order 30.1: marked copies in file search and cleanup, Memory Book marking step, browser-made downloads, shared library content
- [ ] Waits on the owner: worker hosting, signing certificate, authorization to switch processing and enforcement on

# Centralized AI content marking, stage 1 (2026-12-18, order 28)

- [x] Shared origin record per content item with an unchangeable operation history; origin derived from server-side operations and kept through editing and export
- [x] Central decision rules (visible disclosure, invisible watermark, content credentials, nothing required, review), recognition of verified existing markings, interfaces for provider and own marking
- [x] Default visible mark: official European Commission AI icon, bottom-right, 50% variant, black or white by contrast
- [x] Central marking records, duplicate protection, release guard (prepared, enforcement locked off)
- [ ] Later orders: provider integrations, product export integrations, administrative pages, activation
- [ ] Owner to confirm: icon size (7% of the shorter side), review for AI text, no visible icon on sound
- [ ] Not verified at runtime (no tests, audits or generated content, as requested)

# Customer support stage 7: AI assistant (order 26)

Built, switched off, nothing exercised (no tests, Preview checks, AI requests or accounts, by the owner's instruction).
- [x] Generator function "Customer Support AI" (primary/backup) in generator management
- [x] Support Knowledge Base (articles, FAQ, approval, history)
- [x] FAQ → AI → human workflow, handover rules, no AI after human takeover
- [x] Operator suggestions, summaries, knowledge search (drafts only)
- [x] AI Assistant Management page, limits, statistics, unanswered questions, audit
- [ ] Waits on the owner: authorize activation; choose the models in generator management; confirm the default limits (200/day, 3000/month, 3 at once); write and approve knowledge articles
- [ ] Not built: usage-alert emails (in-app counter only); Order №27 (retention, final stage)

# Joint customer assistance, completion (2026-12-16, order 25.1)
- [x] Live project preview for the operator of a running session in all four editors, from the customer's open editor, with pictures served only while the session runs
- [x] More permitted changes: full text look, card artwork variant, library music and volume (Live Cards, video greeting), video greeting action text and sound levels, Memory Book page layout, photo placement, frame and decorations
- [x] Consent question delivered at once on the customer's open page; sign-out ends the session at once; preview opening recorded in the session history
- [ ] Not supported: Create Card music, Memory Book music and page backgrounds, video greeting length, voices, scene choice and photos, cover/leaf designs, dragging in the preview
- [ ] Joint assistance is switched off until the owner authorizes activation
- [ ] Not verified at runtime (no tests, Preview checks, accounts, projects, sessions or credit transactions, as requested)

# Customer support, stage 6 of 8 (2026-12-16, order 25)
- [x] "Joint Customer Assistance" permission (Super Admin grant only, not implied by an admin role); request from a support conversation, customer consent window, active bar with "Stop Assistance", automatic ending (time, absence, withdrawn permission, switched off)
- [x] Permitted changes in all four editors, applied by the customer's own open editor: card and Live Card greeting text and its look; video greeting recipient, occasion, scene description, greeting text; Memory Book text of the open page and its look
- [x] "Joint Customer Assistance" administration page: switch, session length, sessions, action history, immediate termination
- [ ] Joint assistance is switched off until the owner authorizes activation
- [ ] Not verified at runtime (no tests, Preview checks, accounts, projects, sessions or credit transactions, as requested)

# Customer support, stage 5 of 8 (2026-12-16, order 24)
- [x] Automatic translation through the existing DeepL connection for customer conversations, the internal chat and internal notes: working language per employee, customer language for replies, stored and reused translations, "Show original / Show translation", protected links and references, limits, retries and pauses
- [x] "Translation Settings" page (Admin and Super Admin): switches, limits, connection state, usage, optional price for cost estimates; changes in the administrative audit log
- [x] Administrators in the colleague search; internal notes update live
- [ ] Translation is switched off until an administrator turns it on in Translation Settings
- [ ] Not verified at runtime (no tests, Preview checks, translations, provider calls, accounts, conversations or messages, as requested)

# Customer support, stage 4 of 8 (2026-12-16, order 23)
- [x] Internal Staff Chat: team chat, private conversations, colleague search with availability, files, unread counters, in-app notice, live updates; shared request references, requests for help, transfer from the chat, internal notes on a request
- [x] Three new individual permissions (internal chat, internal notes, history of every customer); customer history narrowed to own customers; operator display name shown to customers; workspace entry in the personal dashboard; live removal from the previous operator's list
- [ ] Not verified at runtime (no tests, Preview checks, employees, conversations, requests or messages, as requested)

# Customer support, stage 3 of 8 (2026-12-16, order 22)
- [x] "Operators and Permissions" (Super Admin): appoint from existing accounts, names, job title, eight individual permissions, products, personal limit, deactivation with kept history; automatic assignment switch and default limit
- [x] Operator workspace for staff without an admin role: new available, my requests, awaiting customer, transferred, completed; availability statuses, workload, individual unread counters, menu indicator
- [x] Assignment: atomic acceptance, manual assignment, transfer, automatic assignment (off), priorities, full assignment history; localized product names
- [ ] Not verified at runtime (no tests, Preview checks, operators, requests or messages, as requested)

# Customer support, stage 2 of 8 (2026-12-16, order 21)
- [x] Admin section "Customer Support": landing page, Customer Requests, request page (conversation, reply with files, status, history), Customer Search, individual customer page, Support History; Admin and Super Admin only, checked on the server
- [x] Live updates in both directions through database change signals on support requests, with a 20-second reload fallback; support button movable and raised on phones
- [ ] Not verified at runtime (no tests, Preview checks, requests, messages or attachments, as requested) — including whether the live connection opens in this project

# Customer support, stage 1 of 8 (2026-12-16, order 20)
- [x] Floating support button on the customer-facing site and a Support section in the dashboard: own requests with reference numbers, messages, attachments, statuses, unread counters, request context; six languages
- [x] Database foundation (requests, messages, attachments, status history) with own-rows access, duplicate protection and private attachment storage; nothing is deleted automatically
- [ ] Not verified at runtime (no tests, Preview checks, requests, messages or uploads, as requested)
- [ ] Support files are not listed in the unified customer file search

# Password recovery (2026-12-14, order 12)
- [x] "Forgot password" sends the recovery link, "new password" page saves it only for a session opened from a recovery link; neutral answer for any address; validated return path (gift page) kept through the e-mail link
- [ ] Not verified at runtime (no tests, e-mails, accounts or redemptions, as requested); the recovery e-mail itself uses the standard sender and template

# Gift card delivery and one-time redemption (2026-12-14, step 10)
- [x] «Отправить подарок» shares the gift's own front picture with the saved-language message and personal link, with download / copy-message fallbacks; customer link-disabling removed
- [x] Recipient page: «Активировать подарок», sign-in or registration returning to the same gift, atomic one-time redemption into the recipient's wallet with a history record
- [ ] Not verified at runtime (no tests, Preview checks, purchases, redemptions or sending, as requested): the drawn picture against the on-site card, share sheets of real phones and messengers, return to the gift after e-mail confirmation of a new account
- [ ] Owner decision: gift credits are added to the recipient's bonus balance (not the purchased one); there is no administrator screen for switching a link off yet

# Generator failure protection (2026-12-13)
- [x] Automatic restriction limited to the specific generator; API keys and provider accounts are never restricted automatically; every confirmed failure opens/updates an incident; model-unavailable restricts at once, other failures after three in a row; key/account errors are shown only
- [x] Replicate text/transcription/design errors now carry their HTTP status so they reach monitoring and fallback
- [ ] Not verified at runtime (no tests, Preview checks or generations, as requested); other provider adapters that throw errors without a status (e.g. the Live Cards Replicate image runner) were not reviewed

# Gift card admin: final design improvements (2026-12-12)
- [x] Greeting-card font library connected to the gift-card text editor; drag/resize of text layers on the preview; one common reverse side (role 'back' in the same library) with a fixed greeting area
- [ ] Owner: upload the reverse-side picture (cream, gold border, small ribbon), place its texts and put it into effect; nothing was uploaded, published or checked in Preview, as requested

# Website Design targeted fixes (2026-12-11)
- [x] Inspected permanent background deletion; made the existing R2/B2 backup pause atomic and re-check it before provider deletion, without deleting files or changing the database
- [x] Confirmed existing task-aware automatic model routing, compatible fallbacks, manual selection and explicit paid-generation approval; no AI code or settings changed
- [x] No tests, Preview checks, generations, deletions, publication or activation, as requested

# Live Cards uncertain/stuck paid animation recovery (2026-12-06)
- [x] Durable review fields (migration 0079), read-only recovery in existing reconcile sweep, customer "needs support" status in six languages, Admin problem-jobs panel with status check/review/resolution/evidence-bound refund
- [ ] Owner-approved verification: real uncertain Runware case, Replicate review path, admin refund idempotency; background sweep relies on existing schedule targeting the stable Preview URL

# Live Cards existing R2/B2 storage integration (2026-12-06)
- [x] Product routing live_card switched to r2 for NEW sessions; existing sessions stay pinned (legacy); existing R2/B2 code paths reused
- [x] Lifecycle conflicts reported, behavior not changed: pre-delivery retirement/deletion of variants, share not starting countdown, per-animation delivery, recovery clearing deadlines, R2 visual cleanup blocked
- [x] User Live Cards detail shows user/order IDs, first delivery, R2/B2 status, size, SHA-256 match per file
- [ ] Owner decision on lifecycle conflicts; then order-wide deadline, share-starts-countdown, R2 visual cleanup
- [ ] Do not run tests, browser/runtime checks, provider calls, generation, cleanup, migration, deletion or publication; report implementation separately from owner verification

# Atomic image attempt reservation (2026-12-06)
- [x] Add durable service-only reservation, token-fenced pre-submit recovery and idempotent completion/release for Create Card and Live Cards; atomic first-free release shares the session lock
- [x] Integrate persistent retry identity and fail-closed provider uncertainty handling without changing prices, purchased quantities, variants or storage; no provider calls or paid activation
- [x] Prepare narrowly scoped policy tests without executing them; record implementation versus verification and preserve all unrelated work
- [ ] Owner-approved verification only: concurrent last-attempt requests, repeated IDs, pre-submit restart/fencing, lost provider response, stored-result replay, confirmed failure/free-right return; tests/browser/provider work explicitly not authorized in this request

# Create Card Preview music readiness (2026-12-06)
- [x] Correct persisted generator state, failed-toggle state and safe metadata-only connection diagnostics; empty Runware search is unknown, not proven generation failure
- [x] Save Replicate 2.6 Primary / Runware 2.6 Backup and enable only those two model entries; all four paid runtime switches remain false
- [x] Prepare audited Super Admin runtime controls, timestamp CAS, missing-price/duration/background indicators and fail-closed Create Card readiness
- [x] Prepare an independently authenticated optional Preview callback reusing the same bounded processors; preserve the existing managed callback and document external setup
- [ ] Confirm the new callback is served by hosted Preview after code synchronization: currently hosted new path 404, existing path 401, local new handler 503; local verification is not hosted acceptance
- [ ] Connect external durable wake/retry/drain scheduling and MUSIC_PREVIEW_CALLBACK_SECRET; blocked by an unselected/unconfigured external scheduling integration, not by worker deployment
- [ ] Owner sets Create Card first/repeat instrumental and vocal prices, durations and availability, then explicitly activates existing switches; no invented business values or automatic paid activation
- [x] Confirm endpoint ID syntax and existing secret presence; preserve R2/B2, exact delivery and order cleanup; 16 focused mocked/non-provider checks and automatic build pass, no browser/paid/deletion/publication runs

# Create Card music activation in Lovable Preview (2026-12-05)
- [ ] Connect existing durable music/MP4 processing to private Preview: available managed schedule tools have no deployment selector; production callback returns 404 and no heartbeat exists
- [x] Owner manually deployed the separate RunPod MP4 endpoint and saved its ID; configuration presence confirmed, actual processing unverified, Memory Book unchanged
- [x] Identify required existing configuration without inventing values: no music tariffs, no saved music model routing, all runtime flags false; prices/settings/other products unchanged
- [x] Report actual readiness and exact manual blockers; HTTP entry-point/account metadata diagnostics only, no automated/browser tests or paid content

# Independent music and MP4 processing (2026-12-05)
- [x] Extend existing operations to Create Card, Live Cards and Memory Book with product ownership, independent claims and fair bounded concurrent dispatch; exclude PVG
- [x] Complete provider-local capacity/pause safeguards, disabled-state reconciliation and refund retry visibility
- [x] Prepare revision-fenced wake signals, full-queue retry/refund/drain plan and authenticated managed callback; subsequently registered one managed music-process schedule every two minutes
- [ ] Connect an external managed scheduling bridge to consume wake revisions and create/rearm/unschedule callbacks; blocked by missing supported runtime management integration and separate activation approval
- [x] Prepare configurable separate CPU MP4 worker and independent MP4 dispatch
- [x] Adapt existing product music UI, R2/B2 inventory, retention and Admin controls without changing existing prices/deadlines
- [x] Document implementation versus external dependencies in Russian; no tests, paid requests, deletion or publication

# Shared music generators and Create Card MP4 (2026-12-05)
- [x] Current continuation: editable automatic lyrics, saved cross-device briefs/choices, exact PNG/MP4 delivery/recovery, provider reconciliation/circuit breaker, atomic library publication and existing-engine order-media cleanup; no tests, provider calls, deletion, pricing changes or activation
- [ ] Automatic queue wake/retry/drain: one managed music-process schedule is registered but its unpublished production target returns 404; private Preview target selection is unavailable and all runtime switches stay false
- [x] Prepare durable private music operations, charge-linked refund functions, token-fenced provider attempts, existing Admin vocal/draft/tariff controls, order music panel/history and separate MP4 integration; all activation flags remain false and no actual generation/delivery is claimed
- [ ] Activate externally managed background dispatch and separately approved MP4 endpoint; hosted wake/retry/drain and actual delivery remain unverified and disabled
- [x] Read requested scope, existing shared library, generator controls, server-only credentials and provider documentation; no provider calls made
- [x] Owner approved preparing a separate static-image/full-audio MP4 processor; service launch must be agreed separately, and the existing Memory Book endpoint stays untouched
- [x] Prepare separate RunPod worker source for static final PNG + full stored audio, H.264/AAC, strict allowed storage hosts and returned SHA-256/size; no service launch or invocation
- [x] Add all four models to existing Primary/Backup selectors, default-disabled without selected generators; add persistent six-language Admin opt-ins restricted to official Lyria support
- [x] Prepare separate provider schemas, saved-config eligibility and submission/status adapters; no blind retries/fallback, no fictional duration controls or provider costs
- [x] Owner separately deployed the MP4 endpoint and supplied its ID; no paid MP4 job was invoked or verified
- [x] Prepare durable provider attempts/history, private audio persistence and charge-linked refunds; generation remains disabled until dispatch, cleanup and delivery are complete and separately verified
- [x] Extend existing Admin library/vocal creation and pricing controls without setting customer prices; real song generation remains disabled
- [x] Implement private order-owned music, one-final-file PNG/MP4 delivery/recovery, Admin inventory and verified order-media cleanup code; no actual generation/delivery/deletion performed
- [x] No existing prices/settings/credentials/customer files changed; no tests, browser, paid requests, cleanup, deletion or publication performed

# Unified Create Card order management (2026-12-03)
- [x] Replace the flat Admin list with expandable all-user orders, search and creation-date sorting; show every variant and draft without the 12-image customer limit
- [x] Add safe variant recovery into the same unfinished order; completed orders expose only the exact delivered final for free re-download
- [x] Make variant deletion reference-aware and preserve other order files; keep existing authorization, DELETE confirmation, verification and audit; retain unavailable tombstones as the owner confirmed
- [x] Move completed retention to one original order-wide deadline covering variants, drafts and final files; preserve explicit trash deadlines and unknown-history protection
- [x] Preserve one-order/one-delivery, selected-variant persistence, R2/B2, global settings, prices, generators and all other products
- [x] No tests, browser runs, generation, cleanup, deletion, file migration or publication performed per task; automatic build log is OK, real devices and actual recovery/deletion remain unverified by explicit restriction

# Create Card storage audit, restore & permanent delete (2026-12-02)
- [x] Read-only physical inventory of all 80 cards (R2/B2 HEAD, SHA-256, legacy)
- [x] Recovery panel: list stored cards, search by User/Card ID, storage/backup columns, restore gated on real files with B2→R2 / R2→B2 repair
- [x] Admin/Super Admin-only Delete permanently via verified engine; disposable test card restored from B2 and purged (all copies verified gone)
- [ ] Signed-in click-through of the panel on the real Preview and on a real customer card (not done; no real card restored or deleted)
- [ ] Two Dec-1 cards (3d6c45b0, 88fd9a2d) have no expiry deadline; left unchanged per "do not alter deadlines" — owner decision

# Create Card Admin recovery/retention visibility (2026-12-02)
- [x] Reproduce the current route as signed-in Super Admin; real Preview remains behind Lovable sign-in and is not claimed verified
- [x] Keep recovery and assistant-permission panels visible with explicit loading/error/retry states
- [x] Keep both active global Create Card periods visible; remove only the duplicate shared trash control from this page
- [x] Surface real settings read errors instead of fallback values; preserve deadlines, R2/B2 and other products
- [x] Verify existing-card search, real 7-day values, idempotent persistence/audit, simulated error/retry, six retention tests, typecheck and build
- [ ] Authenticated real-Preview and separate Admin/authorized-assistant acceptance remain unverified; no recovery or grant mutation was performed

# Create Card 7-day retention & recovery (2026-12-01)
- [x] Save final card with text to R2/B2 on download; 7-day keep after download
- [x] Create Card-only 7-day bin (Live Cards keeps its setting); cleanup uses retention anchor
- [x] Admin/Super Admin recovery + restricted assistant recovery permission (not all Editors), logged
- [x] Free re-download of recovered card in cabinet
- [x] Focused tests + build
- [ ] Live check: a real download storing the final card in R2/B2 and a signed-in recovery + re-download (needs a new card download in Preview)

# Create Card conditional global R2 activation (2026-12-01)
- [x] Check 1: ordinary Chromium navigation to the actual Preview /dashboard/cards redirects to Lovable login/auth-bridge; the application and existing test order are inaccessible. No localhost substitution or security bypass.
- [x] Check 2: existing daily cleanup schedule active at 03:00 UTC; dispatcher enabled; zero expired drafts (including R2), no recorded non-test automatic Create Card operations. No cleanup invoked or synthetic expiry created.
- [x] Read back Create Card global routing: legacy. No generation, file/data changes, migration, deletion or publication.
- [ ] Verify text-overlay final save and ordinary download using the retained R2 test order: blocked by real Preview access requiring a Lovable login session unavailable to this browser.
- [ ] Activate R2 for NEW Create Card orders only after the actual Preview flow passes; activation intentionally withheld while verification is blocked.

# Obsolete Create Card Admin draft cleanup (2026-12-01)
- [x] Inspect only Admin draft storage, verified cleanup and existing retention settings; no cleanup executed and no customer/Admin draft changed.
- [x] Owner approved 30 days after explicit Admin draft deletion on 2026-12-01; saved the standing rule. One read-only schema check confirms no deletion/deadline columns and cleanup_operations accepts only existing non-draft entity types; no files or rows changed.
- [x] Owner authorized minimal schema changes: immutable explicit retirement/deadline, retained source order identity, distinct draft entity, service-only exact-key backup freeze. New columns verified present; no existing draft backfill.
- [x] Connect automatic/manual R2 draft cleanup to the verified engine and existing Admin monitor; source card/order, other draft/registry references, ownership, platform mode and backup leases fail closed. Existing schedule unchanged; legacy drafts retained.
- [x] Three individual cases: two unit cases (exact 30-day boundary and uncertain/unfinished protection) passed; ONE 48-byte disposable draft with matching R2/B2 SHA-256 and two B2 versions tested automatic R2 deletion/interruption then signed-in manual retry, physical absence/zero B2 versions, VERIFIED_DELETED attempt 2, row finalization and refreshed UI/Admin readback. No historical cleanup.
- [ ] Global routing remains legacy; hosted scheduler delivery of the new processor and a real newly rejected-card/source-order lifecycle have not been exercised. Historical drafts without source order identity and legacy files remain protected, not cleanup candidates; physical devices/Safari/Edge unverified (12 read-only Chromium viewport categories only). No global activation authorized in this task.

# System R2 → B2 durable backups (2026-12-01)
- [x] Extend system registration/CAS leases using existing placements, multipart transfer and private scheduler; no schema/routing/customer changes or historical recopy.
- [x] Show system errors/retries and current-revision SHA-256 validation in existing Admin; focused checks plus one retained 59-byte file with matching hashes and real signed-in Admin readback; 26 existing asset records unchanged.
- [ ] Hosted automatic recovery remains unverified: existing callback changed the test status to present without the new verified stage/attempt marker. Callback configuration is preserved; requires the updated preview processor and a subsequent exact-test-job recovery observation, not publication or new uploads.
- [x] Report limited readiness and no deletion/generators/publication; large-file/interruption/conflict checks are automated simulations, not real-video or physical-device tests.

# Daily cleanup safety check (2026-11-30)
- [x] Found automatic cleanup missing active-rights checks; paused only cron job 1 and card_purge_dispatch_config, preserving configuration/history and all other jobs.
- [x] Read-back confirms cron inactive/config disabled and no in-flight cleanup; zero due entities, all global routing legacy; test audit records and prior 39-PVG record finalizations distinguished from unknown physical history; Russian report delivered. Backup switch remains enabled, Memory Book jobs unchanged; no cleanup calls/files deleted/publication.
- [ ] Reactivation requires explicit owner approval and a separate verified safety fix.

# Storage cleanup dry run only (2026-11-30)
- [x] Inspected existing retention, registry and provider metadata for Create Card, Live Cards and PVG only; no application code changes.
- [x] Deduplicated 440 registry references to 396 unique objects; found zero safe candidates and 122 review objects, including 96 unlinked objects; Russian report delivered.
- [x] Confirmed legacy routing, no deletion/migration/publication and no real cleanup operations; documented pre-existing active daily purge schedule instead of falsely claiming cleanup is disabled.
- [x] Owner subsequently authorized a safety pause only; real cleanup/reactivation still requires separate explicit owner approval.

# PVG Preview end-to-end R2/B2 verification (2026-11-30)
- [x] Confirm global routing remains legacy; create disposable sign-in; run existing PVG regression tests without provider costs.
- [x] Fix PVG-only header overflow (23/84 initial cases); repeat 84 Chromium layout/language checks with zero overflow/raw keys/runtime exceptions; verify scene/greeting save, refresh and Cabinet readback without generators; 110 unit tests passed.
- [x] Isolated expiring PVG-only override for a disposable account; 10 test credits via Admin; one R2-pinned project: scene, library voice, one 5-second video, platform music mix; 8/8 files R2+B2 SHA-256 match; Storage Admin search by user/project; override and temporary admin role removed; global routing legacy.
- [x] Fixed mix key losing ".mp4" (80-char name limit) and PVG Cabinet header overflow on tablet landscape/laptop; 108/108 viewport×language×page checks; 110 unit tests.
- [ ] Real share sheet (navigator.share mocked only; delivery after download closes the project), finished-film access after delivery (Cabinet hides delivered projects — owner decision), physical devices/Safari/Edge: not done.

# Memory Book expiration and recovery reserve (2026-11-28)
- [x] Authoritative entitlements, locked 30-day lifecycle and server access gates; real books dry-run and protected IDs.
- [x] Configurable restoration, explicit owner consent, atomic payment, Admin protection/audit and six languages.
- [x] Leased exact-object deletion with independent provider verification, pause and legacy safeguards.
- [x] 37 isolated DB checks, 250 unit tests, private daily schedule, Russian report; no publication.
- [ ] Physical disposable R2/B2 deletion, browser/6-language/device matrix, hosted scheduler delivery: not run; live deletion stays off.

# Memory Book automatic storage renewal (2026-11-28)
- [x] Customer consent, server-only atomic renewal, bounded retries and deduplicated in-app reminders.
- [x] My Storage controls and read-only Admin history in six languages.
- [x] 22 live disposable DB checks, 33 local PostgreSQL checks, 243 unit tests, real browser consent/cancel/date/notification/Admin readback, 72 viewport/language cases; original books/wallets/ledger/placements identical; Russian report, no publication.
- [x] Managed private hourly schedule configured; authenticated local processor renewed only disposable books and rejects public keys.
- [ ] Hosted scheduled delivery: configured target has not been verified (hosted preview returned 404); physical devices/Safari/Edge and non-empty asset acceptance require unavailable deployment/device/test-media access.

# Memory Book admin management (2026-11-28)
- [x] Reuse pricing/storage/retention panels; six sections and six-language labels.
- [x] Disabled unpriced six-month offer, atomic free support grants, immutable history and deadline guards.
- [x] 20 real disposable database checks, 10 isolated settings checks, 228 unit tests, two signed-in support/viewer flows, 72 viewport/language combinations; protected books/wallets/purchases/placements unchanged; Russian report, no publication.
- [ ] Physical devices/Safari/Edge and non-empty completed asset verification: unavailable devices; no customer files or purchases tested.

# Memory Book customer collections (2026-11-27)
- [x] Separate entry, working, completed and purchased-storage routes; reuse existing actions and six-language design.
- [x] Verify owner read-only navigation: 96 Chromium viewport/language cases, editor/viewer, share dialog, mocked paid classification/loading/error/retry; 215 unit tests; protected records/wallets/pages/shares/purchases hashes unchanged; Russian report delivered, no publication.
- [ ] Physical devices, Safari/Edge and full ZIP/paid purchase acceptance: unavailable devices; real payments/download not run in this read-only task.

# PVG atomic final payment
- [x] Trace existing debit, job creation, provider submission and refund paths.
- [x] Secure atomic paid jobs, stable retries, provider uncertainty and linked refunds without changing prices or attempts.
- [x] Execute 22 isolated database checks (real concurrent purchases/refunds), 15 PVG unit/mock tests, six-language browser checks and 12 viewport categories; verify orphan refund in signed-in UI and remove disposable data; deliver Russian coverage report.
- [ ] Full live provider/download and physical OS/device acceptance: requires paid external generation and physical devices unavailable in sandbox; uncertain Replicate acceptance without a returned ID requires provider-side reconciliation, never automatic resubmission.

# Memory Book storage restructuring — current Greeting Studio only
- [x] Oct 28 public viewer: memoized pages/live auto clock, end stop, reproduced swipe repair, six-language controls/selector, responsive media and localized recovery; 18 Chromium matrix cases, 4 portrait auto cases, 2 Firefox full cases, owner navigation and 20 unit tests; Russian report delivered. Books/shares hashes unchanged, no storage/ZIP/publish changes.
- [ ] Oct 28 full viewer acceptance: original PJ-GAHSSL needs the affected Android or its exception log; physical Safari/Edge/device and H264 video/audio/fullscreen checks unavailable in sandbox. Historical crash not reproduced, so its exact cause/final resolution is not claimed.
- [x] Oct 27 public viewer: fixed reproduced responsive engine reset (1px height change); both existing links passed full forward/back navigation in 14 viewport sizes, Firefox, auto/end/restart, photo enlargement and owner/offline navigation. Russian report records unverified physical devices/Safari, unavailable video codecs and inconclusive forward swipe. No books/links/storage/export changes or publish.
- [x] Oct 26 disposable finalization executed: 6/6 R2+B2 package hashes, atomic activation, 7 working keys/versions cleaned with failure/resume, viewer/video/music and controlled offline ZIP, exact 13-key removal; existing books/shares/wallets/placements unchanged. Full photo composition and normal-origin ZIP acceptance remain unverified; see Russian report.
- [x] Fix bounded destination checks, durable leased retry queue and diagnostics; verify real callback, disposable R2/B2 files, concurrency/expired leases and repair only authorized test-book video; both reserves SHA-256 verified, Admin 2/2.
- [x] Activate and verify external automatic scheduling on the stable preview callback (Oct 26).
- [x] Verify current Greeting Studio database/R2/B2 connections read-only; owner's clarification supersedes separate-environment assumptions. No other project access.
- [x] Add working keys, retained video originals, checksum/multipart copies, atomic completion, resumable cleanup and existing Admin controls; preserve existing books and tokens.
- [x] Verify disposable-book R2/B2 checksums, final package, exact-version cleanup, restore, manual emergency resolution, signed-in Admin verification and signed-out share controls; remove only test assets/book/link.
- [ ] Full browser photo/video/music/ZIP lifecycle: localhost storage access prevents reliable media/ZIP checks; no migration acceptance until verified from an allowed origin.
- [ ] Existing-book migration remains disabled; separate approval and full lifecycle verification required.
- [x] Deliver Russian implementation/test report distinguishing tested subset from incomplete acceptance; do not migrate existing books without separate approval.

# Remaining global interaction freeze
- [x] Inspect repeated modal/navigation cycles, pointer hit-testing, and global locks; freeze not reproduced.
- [x] Deliver diagnosis without speculative application or dependency changes; no remaining root cause confirmed.
- [x] Verify 1/5/12 desktop and touch cycles and five viewer departures; existing viewer cleanup preserved.

# Memory Book viewer cleanup
- [x] Dispose page-turn engines on route unmount and keyed replacement; cancel owned frames/timers.
- [x] Verify five visits, enlarged-media departures, autoplay departure, resize replacement, and pending mobile tap departure leave zero old viewer resources.

# RunPod processed-video integration
- [x] Connect server-only RunPod submit/status with persisted duplicate-safe jobs.
- [x] Replace active browser assembly; preserve editor and confirmation flow.
- [x] Verify output before finalization and backup; originals now survive until verified whole-book cleanup.
- [x] Run focused contract and controlled RunPod/UI tests: A/B/D passed, 20 tests passed; C skipped (no existing safe silent source). Browser playback could not be verified because sandbox Chromium lacks H264/AAC codecs; independent FFmpeg decode/order and SHA256 passed.

# Previous photo/source-video upload fix
- [x] Keep direct signed R2 uploads and remove legacy writes for Book Materials only.
- [x] Preserve diagnostic failure categories and verified registration/backup.
- [ ] Configure current bucket CORS: blocked by bucket configuration API returning 403; no configuration credential is available. External preview redirects to editor, so the live frame origin needs confirmation before changing its allowlist.
- [x] Controlled photo and source-video failure checks: direct PUT aborted, no legacy writes, no material added, safe diagnostic category visible.
- [ ] Successful photo/source-video R2+B2 checks: blocked by localhost CORS denial and unavailable bucket configuration permission. No substitute server upload performed.
- [x] Apply required package security update; eight targeted tests passed; latest project check is build OK, including the minimal root error-component type compatibility adjustment.
# Finished-video classification correction
- [x] Diagnose assembled-marker loss and page references: source FK is ON DELETE SET NULL; completed jobs preserve confirmed output IDs.
- [x] Apply shared classification and server source rejection without storage/processing changes.
- [x] Verify 32 targeted tests and real signed-in tabs/picker/direct rejection/return refresh; report distinguishes fresh assembly (not rerun) from verified current output.
- [x] Memory Book: "Use as finished" for ≤5-min uploads + visual finished-only page video gallery

## Automatic R2 → B2 backup (Oct 26)
- [x] Explain HEAD 403 in the adapter (provider code/message, NoSuchKey or exact-key listing) and record a code-version marker per attempt.
- [x] Preview runs explain-403-v1; scheduler enabled; 4 test-book reserves recovered automatically; 6/6 SHA-256 match.
- [x] 15 disposable live-scheduler cases passed and idle shutdown confirmed; disposable files removed. Published site still has no build (not published by request).
- [x] Oct 26 browser-upload 403: investigated real execution; failed attempt came from an older server code version (no lease/history), recovered automatically by the scheduler; real browser photo/video uploads with a temporary reserve outage recovered automatically; no code change required.
- [x] Oct 26 fix completed-book ZIP download (save dialog timing, fallback, errors, real e2e).
- [x] Automatic durable Memory Book working cleanup (server dispatcher, retries, leases, Admin status). Hosted preview scheduler delivery confirmed only after next preview rebuild; Admin layout not re-checked on device sizes.
- [x] Real Storage Admin with manual B2 emergency, recovery and return to R2 (tested in isolated scopes; global emergency never activated).

## PVG reliability, callbacks, scheduler, no-speaker (2026-11-25)
- [x] No-speaker (narrator) route through the same atomic payment
- [x] Ambiguous submissions → admin review; signed Replicate callbacks; bounded backoff
- [x] Scheduler on service-only credential; admin attention list
- [ ] Remove the public key from the scheduler call once the new version is live (blocked: deploy)
- [ ] Real paid generation and physical-device/six-language browser matrix (not run)

# Finish and enable safe automatic cleanup (2026-11-30)
- [x] Active-rights check (fail-closed) now runs for automatic and manual cleanup, before each delete and before finalization; covers R2 pins, sharing, scheduled delivery, unfinished jobs, dependent animations and PVG 7-day access.
- [x] Focused tests 29/29; read-only real-data rights check; typecheck/build OK; commit b8011b41.
- [x] Owner-authorized reactivation: cron job 1 and card_purge_dispatch_config enabled; other schedules unchanged; routing legacy; not published.

# Live Cards retention, deletion and recovery (Dec 6)
- [x] Implement order-level delivery/retention, retained variants, independent Admin settings and recovery fences. Unconfigured completed expiry remains disabled until Admin saves a duration.
- [x] Connect exact order inventory to verified R2/B2 cleanup without executing cleanup.
- [x] Report implementation and limitations; no owner acceptance checks authorized.
- [ ] Owner decision: explicitly enable a completed retention duration in Live Cards Admin; prior completed expiry was unconfigured, so no automatic value was activated.
- [ ] Live delivery/recovery/R2+B2 acceptance awaits separate authorization; legacy rows with unsafe relationships stay protected.

# Gift card design library (2026-12-12)
- [x] Library, admin section «Подарочные открытки», text layer editor, customer design choice, one permission, protected deletion.
- [ ] Not run by request: tests, Preview check, real upload/deletion. Later stages: gift purchase (must record gift_card_design_uses), greeting, codes, sending.

# Gift card personal greetings (2026-12-12, step 4)
- [x] Greeting editor in the gift card window: write / keywords / microphone, measured fit, remove, preview on the reverse side.
- [ ] Not run by request: tests, Preview check, real dictation, real greeting generation. Later stage: purchase must store the accepted greeting with the gift.

# Gift card greeting editor completion (2026-12-12, step 5)
- [x] Greeting font choice from CARD_FONTS, browser draft (localStorage) with «Очистить черновик», fit measured after font load with a device-independent readable floor, last valid preview kept.
- [ ] Owner decision in Admin → Generators: «greeting text» has primary Replicate Gemini 2.5 Flash, which Replicate retired (410), and automatic failover is off — keyword greetings fail in every product until the primary is changed or failover is switched on. Not changed by the assistant (owner-only setting).
- [ ] Not run by request: tests, Preview check, generation.

# Generator failure policy correction (2026-12-13)
- [x] Owner requirements updated in memory: no automatic blocking of API keys or whole providers; only a confirmed failed model is excluded; authentication errors are reported as incidents only.
- [ ] Awaiting separate owner authorization: bring code in line (note_generator_outcome still restricts at the first credentials_rejected and has a provider-connection scope; Replicate errors carry no status code so nothing is counted or recorded; confirmed failures below the threshold are not written to history).

# Gift card purchase with credits and «Мои подарки» (2026-12-13, step 6)
- [x] Atomic purchase (gift_card_purchase), purchased gifts table, Cabinet section «Мои подарки», server-saved customization with revision check, navigation after purchase.
- [ ] Not run by request: tests, Preview check, any purchase or wallet transaction. Nothing of this step was exercised.
- [ ] Later stages (not asked): codes, activation and recipient credits, sending, refunds, EUR payment.

# Gift card saving and status fix (2026-12-13, step 7)
- [x] Save indicator, close waits for pending saves and stays open on failure, per-gift browser recovery copy, explicit «Сохранить оформление» (status no longer set by autosave; neutral greeting allowed after confirmation).
- [ ] Not run by request: tests, Preview check, any purchase or save. Nothing of this step was exercised.


# Gift card purchase access and storefront tile (2026-12-13, step 8)
- [x] Greeting tools (write, keywords, microphone, font, save) only for a purchased gift; keyword generation for the gift card goes through an owner-checked server function; purchases always start without a greeting. Store tile shows the front artwork at full tile width.
- [ ] Not run by request: tests, Preview check, purchases, generation. Nothing of this step was exercised.

# Gift card sending and recipient page (2026-12-13, step 9)
- [x] «Подготовить к отправке» (frozen snapshot, one hashed link token), «Отправить подарок» / «Скопировать ссылку», link status and disabling in «Мои подарки»; public recipient page /gift/<token> with preview picture for messengers.
- [ ] Not run by request: tests, Preview check, preparation, sharing, opening a link. Nothing of this step was exercised.
- [ ] Recipient links open for outsiders only on the published site (the site is not published); the preview picture is the front artwork without text, and a gift with the standard orange card has no own preview picture.
- [ ] Later stages (not asked): activation and recipient credits, link regeneration/reactivation, refunds, EUR payment.

# Gift redemption: access to the personal account (2026-12-14, order 14)
- [x] Confirmation with the credited amount and «Go to My Account» on the recipient page (also when the recipient reopens their redeemed link, without redeeming again); account overview shows the real credit total.
- [ ] Not run by request: tests, Preview check, any redemption.

# Greeting Calendar reminders (2026-12-15, order 16, stage 2 of 5)
- [x] Scheduler, notification queue, history, incidents and monitoring data in the database; worker callback; reminder email in six languages; acknowledgement in the calendar and by confirmed email link.
- [ ] Waits on the owner: an email sending domain (none is set up), then the provider adapter, the every-minute schedule (1,440 runs a day) and switching scheduler and delivery on.
- [ ] Not run by request: tests, Preview check, any reminder, email or acknowledgement. Nothing of this stage was exercised.

# Greeting Calendar administration (2026-12-15, order 17, stage 3 of 5)
- [x] Admin section /admin/greeting-calendar: landing cards and six read-only pages, customer / event / event-day history pages, one staff permission, database summaries and indexes.
- [ ] Not run by request: tests, Preview check. The pages have never been opened and the database has no reminder history yet.
- [ ] Later orders: editable calendar settings (order 19).

# Greeting Calendar simplified form and access (2026-12-15, order 18, stage 4 of 5)
- [x] Event form reduced to message, date, time, annual repeat; reminder email uses the message; calendar access with configurable price and duration, consented automatic renewal, admin page "Access and Renewal".
- [ ] Not run by request: tests, Preview check, any activation, renewal or deduction. Nothing of this stage was exercised.
- [ ] Automatic renewals run only when the customer opens the calendar or with the reminder schedule, which waits on the owner (order 16).

# Greeting Calendar settings and final integration (2026-12-15, order 19, stage 5 of 5)
- [x] "Calendar Settings" page (/admin/greeting-calendar/settings): customer limits, scheduler and delivery values, alert thresholds; validated and audited in the database.
- [x] Schedule change history, message instead of recipient/occasion in admin lists, paid / free / opened-only split, bounded history cleanup.
- [ ] Waits on the owner: connect an email service, create the every-minute schedule, switch scheduler and delivery on; functional verification (nothing was exercised).
- [x] Older example page /admin/calendar-settings removed (page, menu entry, translations, data module); only /admin/greeting-calendar/settings remains.

# Customer support, stage 8 of 8: monitoring, administrative control and retention (2026-12-16, order 27)
- [x] Seven pages (statistics, live monitoring, operator performance with individual pages, satisfaction, alerts, action history, settings and retention), customer ratings, AI money limits with recorded costs, background continuation of AI answers, lighter unread updates, Russian/Ukrainian distinction, retention settings and the cleanup mechanism.
- [ ] Not run by request: tests, Preview check, any rating, AI request, translation, DeepL quota check or cleanup. Nothing of this stage was exercised.
- [ ] Waits on the owner: authorization of automatic cleanup (locked off in the database) and of email notifications (no email service connected); a schedule for /api/public/support-maintenance (every minute = 1,440 runs a day) when the AI assistant or cleanup is activated; confirmation of the default thresholds (overdue 60 minutes, workload 20 requests, warning at 80%).
- [ ] Not built: protection of a single internal staff conversation from cleanup on a page; sending alert emails.

# Centralized AI content marking, stage 2: provider integration and marking engines (2026-12-18, order 29)
- [x] File inspection (format, C2PA credentials with hash and signature checks), Runware and per-model Replicate marking rules, the icon engine for PNG and JPEG pictures, one shared engine interface with primary/backup order, central processing with duration, cost, steps and errors; processing locked off.
- [ ] Not run by request: tests, audits, any marking, inspection of a real file or provider request. Nothing of this stage was exercised.
- [x] Order 29.1: source of the independent marking worker (services/content-marking: TrustMark, VideoSeal, AudioSeal, icon on pictures and video, C2PA signing and validation), its signed connection to the engine list, picture icon engine extended (transparency, palette PNG, colour profile, orientation).
- [ ] Not run by request (29.1): the worker was never built, deployed or called; no test was run.
- [ ] Waits on the owner: approval to build and host the worker, then the website secrets MARKING_WORKER_URL and MARKING_WORKER_SECRET; Project Joy's C2PA signing certificate and key (worker host only); a trust list if signers should be reported as trusted; first-build confirmation of the library versions and calls.
- [ ] Order 30: product editor, download, sharing and export integrations; then administrative pages and activation.


## Order 32.2 (2026-12-19)
- Done: page icon decided by recorded origin and documented purpose; rate saved with each processing operation.
- Done: owner clarified that free-description covers and backgrounds follow recorded purpose and centralized rules; unestablished purpose stays uncertain regardless of placement.
- Not run by request: tests, Preview checks.

## Order 33: Provider Finance Management, stage 1 (2026-12-19)
- [x] Separate admin section with landing page and seven pages; provider financial registry (several accounts per provider); financial settings (reference amount, 50 % / 25 % thresholds, refresh interval, monitoring); common adapter interface (no adapter registered); two individual permissions for Admins; audit log; six languages.
- [ ] Not run by request: tests, Preview checks, any save. Nothing of this stage was exercised.
- [x] Order 33.1 (2026-12-19): provider adapters (Runware Models API, Runware Serverless, DeepL, Replicate, R2, B2), expenses read from existing cost records, top-up history, confirmed and calculated balances with corrections, synchronization bookkeeping. Built, not exercised (owner forbade tests and Preview checks).
- [x] Order 33.2 (2026-12-19): provider updates unlocked with a per-account switch and one 15-minute managed schedule; financial warnings with history, the Financial Warnings page and the header indicator. The first real update ran: DeepL answered; Runware refused the existing key (Models API and Serverless).
- [ ] Not run by request: tests, Preview checks. Only the authorized first provider update was executed.
- [ ] Waits on the owner: a working Runware key for account requests (or keep confirming the Runware balance by hand), then switch its updates on in Provider Balances; the real billing currency of the DeepL account.
- [x] Owner confirmed: besides the Super Admin, only Admins with an individually granted permission; Editors never.
- [x] Order 33.1.1 (2026-12-19): expense recording for Live Cards pictures, voice generation, DeepL translation, support AI currency and RunPod Create Card rendering; optional price per second on financial accounts. Built, not exercised (owner forbade tests and Preview checks).
- [ ] Waits on the owner: the DeepL price and currency (Customer Support, Translation Settings), the RunPod price per second (Provider Finance, Financial Settings) and the currency the AI writing service reports its costs in; until then those costs stay unknown.

## Order 34: JOY charity donation box, stage 1 (2026-12-19)
- [x] Donation box on the home page and in the account, donation window (balance, amount, review, confirmation), customer donation history, protected charity ledger, one-step safe deduction, settings record and Admin-only server interfaces for Order 34.1, six languages.
- [ ] Not run by request: tests (a test file was written, not run), Preview checks, any donation. Nothing of this stage was exercised.
- [x] Owner chose the drawn chest; test-account donations stay out of public totals and collections (Order 34.1).

## Order 34.1: JOY charity administration, collection cycles and public reports (2026-12-19)
- [x] Admin section "JOY Charity Donation Box" with five pages (General Statistics, Donation History with CSV export, Collection Management, Public Charity Reports, Appearance and Settings); collection cycles with a configurable target, automatic and early closure, manual transfer confirmations; public page /charity-reports; box shows the current collection, target and progress; replaceable illustration; wallet history label in six languages.
- [ ] Not run by request: tests (written, not run), Preview checks, any donation, upload, translation, report or collection action. Nothing of this stage was exercised.
- [ ] Waits on the owner: the value of one credit in EUR and the collection target (Appearance and Settings), the administrator's switch, and the separate owner authorization to activate donations.

## Order 34.2: four charity corrections (2026-12-19)
- [x] Correction of mistaken transfer confirmations (separate protected record); cleanup of unused charity pictures (built, never executed); searchable country and currency lists; report pages for administrators and visitors.
- [x] Owner's additions: pictures in saved report versions of the action history stay protected; illustration replacement has the same removal lock and removal-state check as report saving.
- [ ] Not run by request: tests (written, not run), Preview checks, any correction, upload, report action or file deletion. Nothing of this stage was exercised.
- [ ] Waits on the owner: authorization before any real picture deletion.

# Accounting stage 7: Financial Control (2026-12-21, order 35.6)
- [x] Page /admin/accounting/control (status, checks, active warnings, provider warnings read from Provider Finance, resolved history, settings), indicator on every Accounting page, two permissions (view_control, manage_control), run with lease, scheduler address /api/public/accounting-control.
- [x] Unit tests of the rules run (control.test.ts). Not run by request: Preview check, any real check run, any settings change.
- [ ] Waits on the owner: grant the two permissions where wanted, set start date and thresholds, switch monitoring on, authorize a schedule for automatic checks.

# Accounting stage 8: finalization and verification (2026-12-22, order 35.7)
- [x] Statement requirement per provider account (required / not applicable / not configured), respected by Financial Control and the completeness indicators.
- [x] Optional payment deadlines on manual expenses and confirmed statements; overdue shown and warned apart from unpaid.
- [x] Provider balance differences in Financial Control with their own thresholds.
- [x] Verification: accounting tests, an isolated database check that undoes itself, export files opened, every Accounting page opened in Preview.
- [ ] Activation of background processes (provider and credit figures refresh, Financial Control monitoring): waits for the owner's settings and confirmation.
- [ ] Payment recording and history import: wait for a real, verified payment provider.

## Order 35.7.1 — Accounting automatic processes
- [x] Settings tab "Automatic processes" (Super Admin only), process table, one scheduler address `/api/public/accounting-processes`
- [x] Single 15-minute schedule created (id 246, owner approved 21 Dec 2026, all processes off)
- [ ] Verify a real scheduled call: waits on publication — the 17:30 UTC call was sent but answered "Project not found" (404) because managed schedules call the published address and the site is not published
- [x] Order 36: combined translation and enhancement of customer picture descriptions (Create Card, Live Cards), one request per attempt; live generation not exercised (owner restriction)

## Order 38.1 — added Replicate music models (2026-12-21)
- [x] Compatible Replicate music models can be registered in Generators, shown with their capabilities, given song languages, activated and assigned as primary or backup; eligibility, readiness and routing recognise them; each attempt keeps the exact validated configuration.
- [ ] Not run by request: tests (written, not run), provider requests, any generation. No model was added or activated.

## Order 38.2 — added Runware music models (2026-12-21)
- [x] Compatible Runware music models can be registered in Generators with settings entered from the provider's documentation (fixed choices only), shown with their capabilities, given song languages within the documented list, activated and assigned as primary or backup; eligibility, readiness and routing recognise them; each attempt keeps its exact settings. No database change.
- [ ] Not run by request: tests (written, not run), Preview checks, provider requests, any generation. No model was added or activated.

## Order 38.3 — added Runware animation models for Live Cards (2026-12-21)
- [x] Compatible Runware picture-to-video models can be registered in Generators with settings entered from the provider's documentation (lengths, picture size, sound switch, MP4); incomplete settings keep a draft with the exact reason; sent animations are followed by their recorded task and model identifier. No database change.
- [ ] Not run by request: tests (written, not run), Preview checks, provider requests, any generation. No model was added or activated.

## Order 38.4 — added Replicate and Runware starting-scene models for Personal Video (2026-12-22)
- [x] Compatible Replicate (from the published description of one exact version) and Runware (settings entered with fixed choices) picture models can be registered for the starting scene in Generators; unsuitable or ruled-out models stay unavailable with the reason; the generator of an attempt is resolved once and recorded before sending.
- [x] Database column `pvg_scenes.generator_adapter` (optional JSON, no default, no constraints) added with the owner's approval on 22 Dec 2026; it holds provider, model, version and adapter settings only — never keys, secrets or customer data.
- [ ] Not run by request: tests (written, not run), Preview checks, provider requests, any generation. No model was added or activated.

## Order 38.5 — added Replicate and Runware final-film models for Personal Video (2026-12-22)
- [x] Compatible models can be registered for the final film in Generators (Replicate from the published description of one exact version; Runware from settings entered with fixed choices; both with the Super Admin's statements about the sound, the route and the longest sound); unsuitable or ruled-out models stay unavailable with the reason; both routes kept; engines resolved once per send; cost from the provider's report or the model's entered cost.
- [x] Database column `pvg_videos.video_generator_adapter` (optional JSON, no default): approved by the owner and applied on 2026-12-22, exactly one statement; holds only provider, model, version and adapter settings.
- [ ] Not run by request: tests (written, not run), Preview checks, provider requests, any generation. No model was added or activated.

## Order 38.6 — added Runware speech models for the Personal Video voice (2026-12-22)
- [x] Compatible Runware speech models can be registered in Generators from settings entered with fixed choices (MP3, how the chosen voice arrives, language, pace, longest text); a model with only its own voices or incomplete settings stays an inactive draft with the reason; the chosen voice is never exchanged; existing routing, queue, failover, storage and cost recording reused. No database change was needed.
- [ ] Not run by request: tests (written, not run), Preview checks, provider requests, any generation. No model was added or activated.

## Order 40 — Admin Overview on real records (2026-12-22)
- [x] The six compact cards read existing Create Card, Live Cards, Video Greetings, Memory Book, registered-account, confirmed credit-purchase and Accounting/Provider Finance records. No demonstration notice, duplicate statistics register or database change.
- [x] Full-administrator authorization plus existing individual Live Cards, Video Greetings and Accounting viewing rights; unavailable or incomplete figures are shown as “Data unavailable”, never invented as zero. Currencies stay separate, and provider top-ups/payments/estimates are not counted as platform costs.
- [ ] Not run by request: tests, audits, Preview checks and external provider requests.


# Order 42 — Manual reward credits
- [x] Database function `admin_award_reward_credits` (migration 0168): atomic, one record per operation ID, active customers only.
- [x] Award Credits action, confirmation dialog, reward history, six languages on Admin → Reward candidates.
- [x] Customer notifications about rewards — Order 43.

# Order 43 — One-time reward notification
- [x] Pop-up in the customer account for each `admin_reward` record, acknowledged on close through the existing in-site notification records (no migration).

# Order 43.1 — Translated reward reasons
- [x] Reason shown in the customer's language via existing DeepL; one saved translation per reward and language in the in-site notification records (no migration); original on failure.

# Order 41.2 — Reward page: all customers, account details, activity ranking
- [x] "All customers" view in pages with name, email, status; search by name, email or User ID; separate "Most active" view; closed-only sessions no longer count as completed (no migration).

# Order 44 — Real Customers page
- [x] Admin → Customers reads the sign-in records, profiles, wallets and the existing order reader; search, status filter, pages, read-only details; demo records and fake actions removed; First Free Greeting kept (no migration).

## Order 71.4 — Free personalized greeting card editor (2027-01-01)
- [x] Public catalog: gold "Create Your Own Card" category right after All, opening a separate collection of editable templates (server pages, loading on scroll, optional category filter); existing categories, cards, search and paging unchanged.
- [x] Catalog → Editable Templates: upload, preview, replace, publish, hide, delete; names with source language and translation through the existing engine; category, display order, download/share permissions; pages of 20 with lightweight thumbnails; shared R2 upload, B2 backup queue and thumbnail resizing reused; actions written to the Activity Log.
- [x] Editor: 0–4 photos (circle, oval, square, rectangle; move, resize, crop, rotate, border, opacity, order, replace, remove), multiple text blocks (approved fonts only, size, colour, alignment, opacity, shadow, outline, move, resize, rotate, order, remove), undo/redo, leave confirmation.
- [x] Layout for desktop, tablet and phone in both orientations; the whole card fits the free space; settings scroll inside their panel.
- [x] Browser-only composition; PNG at the template's own pixel size from the same drawing routine as the preview.
- [x] Download and sharing authorized by the server on every delivery with the Order 71.3 modes and the template's permissions; download fallback where file sharing is unsupported.
- [x] Database: migration 0187 (templates, unused-file records, service-only functions).
- [ ] Unused template files are only recorded; connecting them to the verified cleanup run and any deletion wait for the owner's authorization.
- [ ] Templates whose picture requires an AI marking are held under enforcement until a verified final-composition mechanism exists (same rule as ready-made catalog cards).
- [ ] Not run by request: tests (written, not run), audits, browser and device checks, uploads, translations, downloads and sharing.
