# Centralized AI content marking (stage 1, order 28)

- One marking system for every product, independent of generators and providers. Products and provider adapters never decide a marking themselves: they record operations (records.server.ts) and ask decideMarking (model.ts).
- Origin comes only from recorded server-side operations (content_provenance_operations, append-only). Never infer it from pixels, file names or metadata a customer could set. A plain upload is `unknown`; `user_original` needs proof (`established`).
- Unknown-origin content is never labelled as AI. Established AI involvement with unclear classification gets the general disclosure and `uncertain = true`.
- The three channels (visible, watermark, credentials) are decided and verified separately; a visible icon never satisfies a required machine-readable marking (missingMarkings, content_marking_finish).
- A verified existing marking is `present` and is not applied again; a claimed one is not trusted.
- Changing a rule changes MARKING_RULE_VERSION. An operation other than `export` raises the item's version and makes earlier decisions stale.
- Default visible mark: the official European Commission basic icon, 50% variant, bottom-right, black or white by contrast (icon.ts; unchanged official files in eu-icons/). Do not redraw or restyle it; no wording is added by default.
- Public markings carry only publicMarkingClaims: no user, project, order, prompt or file name.
- Tables are service-only. Enforcement (content_marking_settings.enforced) is locked off by a constraint; unlocking, engines, product export hooks and admin pages are later, owner-authorized orders. Stage 1 calls no provider and changes no generator, editor, storage rule, payment or existing file.
