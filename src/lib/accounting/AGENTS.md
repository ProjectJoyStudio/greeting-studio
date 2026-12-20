# Project Joy Accounting (src/lib/accounting, Orders 35–35.3)

- Access is one rule, in the database function `accounting_can`: the Super Admin always, anyone else only an active row in `accounting_access` holding exactly that permission. No role (Admin, Editor, support operator) gives access, and no setting may restrict the Super Admin — never add a check that makes the Super Admin depend on a grant. Why: the owner must never have to give rights to themselves.
- Every server function reads rights fresh through `requireAccounting` and every change is checked again inside its `accounting_*` database function, which writes `admin_audit_log` (previous and new value) in the same transaction. Rights are never cached, so a revoked right stops at once.
- Only the Super Admin manages access (`accounting_access_set`). Rows are switched off, never deleted.
- A new subsection adds its permission key to `accounting_perms()` and `ACCOUNTING_PERMISSIONS`, and sets `available` in `ACCOUNTING_SECTIONS`. A stored permission never opens a subsection that is not built; unbuilt subsections show no figures and no controls.
- No provider, generator, payment system or product name in this module. A source is a row in `accounting_sources` with an open `source_type` key; a provider's source points at its existing `provider_finance_accounts.id`. Never create a second provider registry; Provider Finance keeps accounts, balances, top-ups and operation expenses.
- `accounting_records` is a protected history (no update, no delete): a correction is a new row with `corrects_id`. Records enter only through `accounting_record_add`; one record per `(source_id, import_key)`.
- Record kinds are classed by `accounting_nature_class` / `NATURE_CLASS`: money_in, money_out, cost, internal. Never add classes together: a provider top-up (money_out) and the use of the same funds (cost) are not two expenses, and internal credits are never income.
- Money is `numeric` in the database and decimal text in TypeScript, never a JavaScript number. An unknown amount is NULL, never 0. Amounts of different currencies are never added; a converted amount exists only with its rate, rate date and rate source. No rate, tax rate or tax rule lives in code.
- Accounting pages read `accounting_period_totals`, never single operations. The totals are kept by the insert trigger on `accounting_records` (a correction takes the corrected record out, a cancellation adds nothing) and exist for one accounting time zone at a time (`accounting_totals_state`; `accounting_totals_prepare` rebuilds in bounded steps). Single records are read only on request, filtered and paged in the database.
- Imports are locked off by constraints (`imports_enabled`, `import_mode`, and `capture_mode` / `history_mode` on `accounting_connections`); lifting them, schedules and provider connections need a separate owner order.
- Categories and sources are deactivated, never deleted; their kind or type never changes.

## Income (Order 35.1)

- Money enters Income only from a confirmed payment record or a manual entry. A started checkout, an unpaid order, used or free credits, a redeemed gift card and a charity credit move are never income; gift cards are bought with credits, so they have no money of their own.
- A connection (`accounting_connections`) ties one existing payment record system of the site to one financial source. A new provider or product adds a row there and passes its events to `accounting_capture_event`; never write a second provider registry or a provider-specific Income page.
- Payment tables only leave a note in `accounting_capture_queue` through their `accounting_capture` trigger, which swallows every error: accounting must never be able to break, repeat or slow a payment. Recording happens apart (`accounting_capture_process`, `accounting_history_import_step`), in bounded batches.
- Every event has its own identity, `kind:eventRef` as the import key, so partial refunds and fees of one payment stay separate records; the payment reference (`source_ref`) makes one payment income only once across connections. A payout is `payment_settlement` (internal), never income; a fee is `payment_fee`, recorded once for Income and Expenses alike.
- Manual income needs a chosen active source and income category (nothing is preselected or assumed) and a form key against double submission. Only manual income can be corrected, by a linked record with a reason (`accounting_income_correct`); automatic records follow their source.
- Net receipts are shown only when nothing needed is unknown: no missing amount, and a recorded fee for every automatically recorded payment. Fees, tax, payouts and exchange rates are never derived or assumed.
- Rights: `view_income` (summary), `view_income_details` (single records), `edit_records` (manual entry), `correct_records` (corrections). Viewing never includes creating or correcting.

## Expenses and Provider Finance (Order 35.2)

- Accounting READS Provider Finance (accounts, readings, top-ups, expense totals, adjustments, operation costs) through its own `accounting_*` database functions, which check the accounting right. Never copy those rows into `accounting_records`, never write to a `provider_finance_*` table, never call an adapter or a provider from here. Why: a top-up is entered once, and a cancellation there must show here by itself.
- Every provider account is an accounting source by `provider_finance_accounts.id` (`accounting_provider_source`, created on first use). No page, branch or key for one named provider.
- Three different things, never added together: money paid in (top-ups, payments — money_out), consumption (cost), and balances (neither). A top-up is not an expense on top of the consumption it pays for; a balance is never income.
- One month of one account counts once: by its confirmed statement (`document_confirmed_expense` with `period_start`, one in force per account and month), else by the provider's own figures (expense totals + operations with a stated cost), with estimates shown apart. Statement, provider figures and estimates are never summed; the difference is shown separately. An operation inside a provider total is left out (`accounting_provider_usage`, same rule as Provider Finance).
- Provider consumption exists by whole months only (`accounting_provider_months`, derived, refreshed one month per call). Never spread a monthly figure over days; a month not consolidated is named as missing, not shown as zero. The page never scans operations; only the reconciliation of one account and month does.
- A manual expense is the cost (`document_confirmed_expense`); its payment is a second, linked record (`monetary_payment`, `relates_to`). Payments never exceed what is unpaid. Manual expenses are refused on provider-linked and connection sources. An expense or statement with payments is corrected only after its payments.
- Reconciliation balances are used only when recorded within three days of the month's edges; without an opening balance nothing is calculated.
- Rights: `view_expenses` (summary and reconciliation view), `view_expense_details`, `edit_records` (expenses, payments), `correct_records`, `confirm_reconciliations` (statements, consolidation refresh). None of them gives anything in Provider Finance.

## Charity Accounting (Order 35.3)

- Accounting READS the JOY Charity Donation Box (collections, donations of a period, confirmations, corrections, reports) through its own `accounting_charity_*` database functions, which check the accounting right. Never copy donations into `accounting_records`, never write to a `charity_*` table, never return a donor. Why: one donation ledger, and a correction made in Charity Management must show here by itself.
- Credits and their EUR equivalents come from `charity_collections` (the state today) and from the donations of the chosen period; the equivalent is the sum of the values saved with each donation, never the current rate. A credit equivalent is never a record, never income and never an expense.
- The only money here is the actual bank transfer: one `charity_bank_transfer` record (money_out), entered by hand through `accounting_charity_transfer_add`, with its details in `accounting_charity_transfers`, its parts per completed collection in `accounting_charity_allocations` and its links to confirmations in `accounting_charity_associations`. All three are insert-only. The transfer counts once, by its record; the parts can never exceed it.
- The receiving foundation is an `accounting_sources` row of type `charity`. No second foundation list.
- A confirmation or a report is never proof of a payment, and a transfer never confirms or publishes anything. Differences (`charityDifference`, `collectionView`) are shown for review and nothing is changed by itself: a transfer that points at a corrected confirmation is flagged, not altered.
- Duplicates: the same bank reference among transfers in force is refused; the same foundation, day, amount and currency needs `confirmSimilar`. Corrections go through `accounting_charity_transfer_correct` (a linked record with its own detail rows).
- Comparison is in EUR only (the currency of every equivalent); transfers in other currencies are listed apart, never converted.
- Rights: `view_charity` (summary, collections), `view_charity_details` (single transfers), `edit_records` (enter), `correct_records` (correct). None of them gives anything in Charity Management.

## Departments (Order 35.3)

- A department is an optional `department_id` on a record, chosen for a manual expense and carried by its payments. It is a dimension of `accounting_period_totals`, so a department total is a breakdown of the same records, never another record. NULL means unassigned and is valid; never assign earlier records.
- Departments live in `accounting_departments` (`accounting_department_save`, `manage_settings`): created by the owner, renamed, deactivated, reactivated, never deleted and never listed in code. A correction may keep the deactivated department its record has.
- Provider statements and charity transfers carry no department.

