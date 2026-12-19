# JOY charity donation box (Order 34, stage 1)

- Credits move only inside the database function `charity_donate` (service role): wallet debit, `charity_donations` row and wallet history rows (txn_type `charity_donation`, source `charity_donation`, reference_id = donation id) in one transaction, serialized per customer `donationKey`. Never debit, refund or record a donation from TypeScript. Why: a repeated click or retry must never take credits twice.
- The browser keeps one `donationKey` per amount until the server answers ok — never make a new key for a retry of the same amount.
- Donations work only when `charity_settings.enabled`, `owner_authorized` and `rate_eur` are all set. No function writes `owner_authorized`: it is the project owner's separate authorization. No rate lives in code.
- Each donation keeps the rate and the EUR equivalent of its moment (numeric, rounded to cents in the database). Never recompute them from the current rate, and never use JavaScript numbers for money: rates and EUR amounts travel as decimal text.
- `charity_donations` is closed to browsers and can never be deleted or rewritten (guard trigger); only `status` may change. The public counter (`charity_public_state`, the one function anonymous visitors may call) sums completed, non-test donations and returns no money, rate or person.
- Customers see only date, credits and status of their own donations (`loadMyDonationsFn`). The EUR equivalent is never shown publicly.
- Origin: the wallet has two balances (purchased, bonus). The split is recorded; what a bonus-balance credit originally was (bonus, gift, promotion, adjustment) is recorded as `not_established` — do not invent it.
- Texts: `charity_settings.titles/descriptions` override the six-language dictionary entries per language when filled; empty means the dictionary text.
- The built-in illustration is `CharityChest` (drawn with theme colours). `illustration_bucket/path/version` are the place for an administrator's replacement in Order 34.1; `CharityBox` is the single place that chooses the picture.
- The "Where the help was directed" link shows only when `reports_path` holds a page of this website.
- Admin interfaces (`loadCharityAdminFn`, `loadCharityAdminDonationsFn`, `saveCharitySettingsFn`) are checked in the database with `is_full_admin`; the Editor role never reaches them.
