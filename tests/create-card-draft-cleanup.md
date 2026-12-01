# Create Card obsolete Admin draft cleanup — focused acceptance

2026-12-01: owner authorized minimal lifecycle schema changes after choosing 30 days from explicit deletion. No historical drafts or files were changed; routing and schedule preserved; no publication.

## Three individual cases

1. `src/lib/cleanup/draft-retention.test.ts`: exact 2,592,000,000 ms boundary, active draft and incorrect deadline protected. PASS.
2. Same file: uncertain ownership, wrong source project, missing facts, active source card and unfinished source order protected. PASS (pure facts/scope tests, not provider work).
3. `scripts/test-card-draft-cleanup.ts`: ONE 48-byte disposable R2 draft, matching SHA-256 in B2 with two exact versions. Automatic engine restricted to its ID deleted R2 and simulated a B2 interruption, recording RETRY_REQUIRED. Signed-in Admin Deleted tab confirmed DELETE and retried the SAME operation: both B2 versions removed, R2/B2 authoritatively missing, zero versions, object VERIFIED_DELETED at attempt 2 and draft record finalized. Refresh and existing Admin monitor showed Completed/manual/test, one verified file, zero unresolved. PASS.

The disposable draft had a random nonexistent source card ID and reused a read-only existing closed source-session identity; no order, balance or existing card was modified. It was inserted with a synthetic expired retirement date to avoid waiting 30 days. No other draft/file was deleted.

## Limits

- Hosted scheduled delivery and a newly generated/rejected real card's complete source-session lifecycle are not verified; no paid generation or publication.
- Historical drafts lacking source-session identity and legacy draft files remain protected. The new source-session field is recorded prospectively, never inferred/backfilled.
- Browser flow ran on localhost as the owner. Read-only tab switching was visible across 12 Chromium viewport categories (desktop/laptop, iPhone/Android phone/iPad/Android tablet and orientations); not physical devices, Safari or Edge.
- Two unit cases ran selectively, no broad suite. The provider interruption and manual recovery are stages of the one disposable integration case, not additional files or deletions.