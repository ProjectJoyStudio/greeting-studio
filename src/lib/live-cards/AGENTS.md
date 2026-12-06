# Live Cards

- Live Card storage is pinned per creation session (live_greeting_cards.storage_routing, server-only via guard trigger); animations and finals follow their source picture's provider, R2 animations/finals use exact per-animation keys and finals upload by signed PUT then server SHA-256 adoption — keeps projects on one provider and callbacks idempotent.
- Paid animation starts/regenerations/retries go through begin_live_card_animation / retry_live_card_animation_charge (card-row lock, charge + durable 'preparing' row in one transaction) and then animation-submission.server.ts with a one-time submission token; engines fail over only after a confirmed rejection, and uncertain sends stay charged as submission_state 'uncertain' for review — never resent or refunded automatically.
