# Centralized AI content marking (stages 1–2, orders 28–29)

- One marking system for every product, independent of generators and providers. Products and provider adapters never decide a marking themselves: they record operations (records.server.ts) and ask decideMarking (model.ts).
- Origin comes only from recorded server-side operations (content_provenance_operations, append-only). Never infer it from pixels, file names or metadata a customer could set. A plain upload is `unknown`; `user_original` needs proof (`established`).
- Unknown-origin content is never labelled as AI. Established AI involvement with unclear classification gets the general disclosure and `uncertain = true`.
- The three channels (visible, watermark, credentials) are decided and verified separately; a visible icon never satisfies a required machine-readable marking (missingMarkings, content_marking_finish).
- A verified existing marking is `present` and is not applied again; a claimed one is not trusted.
- Changing a rule changes MARKING_RULE_VERSION. An operation other than `export` raises the item's version and makes earlier decisions stale.
- Default visible mark: the official European Commission basic icon, 50% variant, bottom-right, black or white by contrast (icon.ts; unchanged official files in eu-icons/). Do not redraw or restyle it; no wording is added by default.
- Public markings carry only publicMarkingClaims: no user, project, order, prompt or file name.
- Tables are service-only. Enforcement and engine processing (content_marking_settings.enforced, processing_enabled) are locked off by constraints; unlocking, product export hooks and admin pages are later, owner-authorized orders. No generator, editor, storage rule, payment or existing file is changed by this module.
- Every engine implements MarkingEngine (engines.ts) and is listed in registry.ts; processMarking (process.server.ts) is the only path that applies markings: claim, inspect, credit what is verifiably in the file, apply only missing required channels, verify each, report duration/cost/steps. A channel counts only after verify(); never add a success path around it.
- An engine that needs something this server lacks is an ENGINE_GAPS entry with its reason, not a stub that returns success. A next engine is tried only after EngineNotStartedError (nothing sent, nothing charged).
- Provider statements (providers.ts) are expectations, never proof: only the inspected file counts. A watermark listed in a valid manifest is `attested` (stored as claimed), not verified, because no detector runs here. Send a marking request parameter only through markingRequestParams with the model's own input names. Never change a provider workspace setting.
- c2pa.ts returns `valid` only when assertion hashes, the c2pa.hash.data binding and the COSE signature all check; anything it cannot check is `unverifiable`. Signer trust lists are not evaluated (`trust: not_evaluated`).
- Valid credentials in a file must survive processing: an engine with `alters` drops them, so without a signing engine the original file is kept (would_remove_verified_credentials).
