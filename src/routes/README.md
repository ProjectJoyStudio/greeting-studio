# Routes

TanStack Start uses **file-based routing**. Every `.tsx` file in this directory
defines a route. Do **not** create `src/pages/`, `src/routes/_app/index.tsx`, or
`app/layout.tsx` — those are Next.js / Remix conventions. The only root layout
is `src/routes/__root.tsx`.

## Conventions

| File | URL |
| --- | --- |
| `index.tsx` | `/` |
| `about.tsx` | `/about` |
| `users/index.tsx` | `/users` |
| `users/$id.tsx` | `/users/:id` (dynamic — bare `$`, no curly braces) |
| `posts/{-$category}.tsx` | `/posts/:category?` (optional segment) |
| `files/$.tsx` | `/files/*` (splat — read via `_splat` param, never `*`) |
| `_layout.tsx` | layout route (renders children via `<Outlet />`) |
| `__root.tsx` | app shell — wraps every page; preserve `<Outlet />` |

`routeTree.gen.ts` is auto-generated. Don't edit it by hand.


## Create Card: independent cards and persistent allowance (Order 79)

- `/create-card?cardId=...` restores that exact owned card through its `generation_package_id`, not the package’s current `card_id`. `/create-card?packageKey=...` opens a blank workspace with an existing owned allowance. No public card links are created.
- The original root `user_card_attempt_sessions` record retains its recorded `paid_attempts`, `paid_credits`, `extra_packs`, free entitlement and reservation counter. Each generated card gets a zero-paid-allowance child context in the same table. The child owns text-editing lifecycle, existing music configuration, immutable PNG/MP4 delivery and its retention clock. The first free entitlement remains separate from paid purchases.
- The additive migration links 38 unexpired cards from open historical packages. Existing card IDs, images, prompts, greeting text, designs, titles, languages, physical file keys, original credit transactions and allowance counters remain. Previously completed and expired packages stay historical and are not reopened. Existing selected-card music records and matching MP4 jobs are associated with that card’s child context without moving files, altering provider payloads or making another charge; their existing job snapshots are retained.
- New generations save exact `reference_photo_ids`; historical unknown selections stay NULL rather than fabricated. `reference_session_key` retains the original private reference association. Shared photo sources remain with the open generation package, protecting other cards and unused allowance; they may therefore be retained longer than one delivered card.
- Purchases call the service-only `buy_independent_card_package` around the existing tariff-confirmed wallet spend, with a unique package/predecessor count. A wallet fence prevents simultaneous different-device starts from purchasing around existing unused allowance or unresolved reserved/submitted/uncertain image work. No customer-supplied amount is debited without matching the saved tariff.
- Existing token-fenced image reservations still increment the root counter at reservation, consume once on a stored result, release once only on confirmed unusable failure and keep uncertain outcomes for reconciliation. Exact pending requests are recovered from the queue on reload; no replacement is submitted for uncertainty. There is no new scheduler or unlimited automatic retry.
- Each successful file delivery closes only its child context and atomically records that card’s original retention anchor and deadline. Global retention recalculation naturally sees one card per child key. Legacy closed orders retain their old history rules. Existing staff deletion/recovery authorization and cleanup activation remain unchanged.
- My Cards uses independent, owner-scoped pages of 25 unfinished/saved cards, completed retained files and unused packages. All counters use server-recorded allowance and six-language plural rules. Restoration, photo preparation, local face detection, server verification and photo load failure have distinct customer messages and retry controls.
- Automatic compilation is the only verification authorized for this order. No tests, audits, browser/device checks, provider verification calls, paid generations or test accounts were run. End-to-end editing, delivery, concurrent-device and photo recovery behavior remain unverified at runtime.

## Create Card prompt preparation (Order 80)

- Create Card uses `prepareCreateCardImagePrompt`, separate from the unchanged Live Cards rules, through the existing configured `greeting_cards.prompt_translation` slot. `greeting-card/prompt.ts` owns professional design instructions, complete JSON answer validation, non-truncating limits and common six-language shape interpretation. Original-language lettering is preserved; only the surrounding image description is English.
- Both character limits default to 3,000 and live in `generator_control.createCardPrompt` in the existing settings JSON. Existing Generators → Create Card controls save through the shared audited settings function; changes require `is_full_admin` and generator-primary permission. Customer reads expose only the two limits. No migration is needed: card/draft prompts and reservation prepared prompts are unbounded text with no 1,000-character check.
- Photo preparation receives structured upload count and independently verified detector count, never reference URLs. Explicit customer people take precedence over fallible detection. Image submission continues using the authorized private references and existing per-model checks.
- Same-attempt preparation reuses `prepared_prompt`; read/write failures, incomplete JSON, unusable answers and overlong output prevent image submission, rather than sending the original description as fallback. The existing terminal attempt/recovery and allowance policies stay authoritative; no new automatic paid replay is added.
- Explicit supported ratios/common orientation wording become adapter parameters. Metadata-stated prompt maxima and format enums/dimensions are enforced; unknown limits are not fabricated. GPT uses only its exact supported shapes. Runware retains its existing size grid. The Create Card desktop/mobile renderer opts into natural dimensions; other product renderers retain their defaults. File composition already uses natural dimensions.
- Rule tests are retained but not run by owner request. Automatic compilation only; live model output, face resemblance and counts, uploads, device appearance and end-to-end delivery remain unverified.
