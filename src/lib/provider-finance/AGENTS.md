# Provider Finance Management (src/lib/provider-finance)

- One registry for all providers: `provider_finance_accounts` (several accounts per provider, never deleted — monitoring is switched off instead) and the append-only `provider_finance_readings`. No page or code path may be written for one named provider; a new provider is a new row.
- Rights: Super Admin, or an Admin holding `view_provider_finance` / `manage_provider_finance`; Editors never. Checked in `admin.functions.ts` and again in `provider_finance_account_save`, which writes the audit record — financial configuration must not depend on page visibility.
- Missing data is `unknown` with no value, never 0; amounts of different currencies are never added or converted — no exchange rates exist in the project.
- The reference amount and thresholds are settings only: saving them never writes a reading, a top-up or a balance.
- Provider data arrives only through `FinanceAdapter` (`adapters.server.ts`); an account without a registered adapter is shown as not connected, never simulated. Credentials stay in server secrets and are never returned or stored in the registry.
