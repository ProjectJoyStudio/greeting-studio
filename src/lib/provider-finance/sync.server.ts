// Synchronization of financial data with providers (orders 33.1 and 33.2): one manual refresh of
// an account and the centralized scheduled run. Read-only requests, authorized by the owner in
// order 33.2. The database decides whether a request may start: the global switch, the account's
// own switch (sync_enabled), monitoring, one request at a time and the retry limits. Nothing here
// is needed for manual records: confirmed balances, top-ups and corrections never pass through this file.
import { adapterFor, type FinanceAdapter } from "./adapters.server";
import type { BillingMethod, SyncOutcome } from "./model";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;
async function service(): Promise<Loose> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}
const DAY_MS = 86_400_000;
/** Whole UTC days asked from a provider's usage report on each run. Finished days are stored once. */
const EXPENSE_DAYS = 7;
const CLAIM_CODES = ["disabled", "busy", "not_due", "not_automatic", "not_monitored", "sync_off", "not_found"] as const;

export async function syncEnabled(): Promise<boolean> {
  const { data } = await (await service()).from("provider_finance_sync_config").select("enabled").eq("id", true).maybeSingle();
  return (data as { enabled?: boolean } | null)?.enabled === true;
}

type Gathered = { ok: boolean; error: string | null; readings: unknown[]; summaries: unknown[] };
/** Asks the adapter for everything it can report. A value the provider cannot give is left out, never filled in. */
async function gather(adapter: FinanceAdapter, account: Parameters<NonNullable<FinanceAdapter["balance"]>>[0]): Promise<Gathered> {
  const out: Gathered = { ok: true, error: null, readings: [], summaries: [] };
  const failed = (reason: string) => { if (reason !== "not_supported") { out.ok = false; out.error = reason; } };
  if (adapter.balance) {
    const r = await adapter.balance(account);
    if (r.available) out.readings.push({ kind: "reported", amount: r.amount, currency: r.currency, details: r.details ?? {}, observedAt: r.at });
    else failed(r.reason);
  }
  if (out.ok && adapter.plan) {
    const r = await adapter.plan(account);
    if (r.available) {
      out.readings.push({
        kind: r.kind, unit: r.unit ?? null, observedAt: r.at,
        details: { plan: r.plan ?? null, renewsAt: r.renewsAt ?? null, quotaTotal: r.quotaTotal ?? null, quotaUsed: r.quotaUsed ?? null },
      });
    } else failed(r.reason);
  }
  if (out.ok && adapter.expenses) {
    const today = Math.floor(Date.now() / DAY_MS) * DAY_MS;
    const r = await adapter.expenses(account, { from: new Date(today - EXPENSE_DAYS * DAY_MS).toISOString(), to: new Date(today).toISOString() });
    if (r.available) for (const day of r.days ?? []) out.summaries.push({ from: day.from, to: day.to, amount: day.amount, currency: r.currency });
    else failed(r.reason);
  }
  return out;
}

/** One refresh of one account. The database decides whether it may start (switch, duplicates, retries). */
export async function syncAccount(accountId: string, trigger: "manual" | "schedule"): Promise<SyncOutcome> {
  const db = await service();
  const found = await db.from("provider_finance_accounts")
    .select("id, provider_key, service_name, account_ref, currency, billing_unit, billing_method, adapter_key").eq("id", accountId).maybeSingle();
  const row = found.data as Record<string, string | null> | null;
  if (found.error || !row) return { ok: false, code: "not_found" };
  const adapter = await adapterFor({ adapterKey: row["adapter_key"] ?? null, providerKey: String(row["provider_key"]) });
  if (!adapter || (!adapter.balance && !adapter.plan && !adapter.expenses)) return { ok: false, code: "no_adapter" };
  const claim = await db.rpc("provider_finance_sync_claim", { p_account: accountId, p_trigger: trigger });
  if (claim.error || !claim.data) return { ok: false, code: "failed" };
  if (claim.data.ok !== true) {
    const code = CLAIM_CODES.find((c) => c === claim.data.error);
    return { ok: false, code: code ?? "failed" };
  }
  let result: Gathered;
  try {
    result = await gather(adapter, {
      id: accountId, providerKey: String(row["provider_key"]), serviceName: String(row["service_name"]), accountRef: row["account_ref"] ?? null,
      currency: String(row["currency"]), billingUnit: String(row["billing_unit"]), billingMethod: row["billing_method"] as BillingMethod,
    });
  } catch (err) {
    console.error("Provider finance: an adapter failed.", err);
    result = { ok: false, error: "provider_error", readings: [], summaries: [] };
  }
  const finished = await db.rpc("provider_finance_sync_finish", {
    p_account: accountId, p_token: claim.data.token, p_ok: result.ok, p_error: result.error,
    p_readings: result.ok ? result.readings : [], p_summaries: result.ok ? result.summaries : [],
  });
  if (finished.error) console.error("Provider finance: the result of a refresh could not be recorded.", finished.error);
  return result.ok && !finished.error ? { ok: true } : { ok: false, code: "failed" };
}

/** The centralized scheduled run: every monitored automatic account whose updates are switched on and that is due, one after another. */
export async function syncDueAccounts(limit = 25): Promise<{ checked: number; refreshed: number }> {
  if (!(await syncEnabled())) return { checked: 0, refreshed: 0 };
  const db = await service();
  const { data } = await db.from("provider_finance_accounts").select("id").eq("data_source", "api").eq("monitoring", true).eq("sync_enabled", true).order("id").limit(limit);
  let refreshed = 0;
  const rows = (data ?? []) as Array<{ id: string }>;
  for (const row of rows) if ((await syncAccount(row.id, "schedule")).ok) refreshed += 1;
  return { checked: rows.length, refreshed };
}
