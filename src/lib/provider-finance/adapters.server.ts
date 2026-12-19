// The common financial provider adapter interface (orders 33 and 33.1). An adapter reads financial
// information of one account from its provider; several providers may share a compatible adapter.
// The adapters themselves are in providers.server.ts. A new provider is a new adapter in that
// list: no page, table or function of the section changes.
//
// Adapters are read-only. They use the server credentials the website already has, never return
// them, and are called only by sync.server.ts after the database granted the request — which it
// refuses while external synchronization is switched off. "records" is the exception: it reads
// the website's OWN records (no request leaves the server), so it is available at any time.
import type { AdapterInfo, FinanceAccount } from "./model";

export type AdapterAccount = Pick<FinanceAccount, "id" | "providerKey" | "serviceName" | "accountRef" | "currency" | "billingUnit" | "billingMethod">;
/** Why information is not available. Never reported as an empty or zero value. */
export type AdapterUnavailable = { available: false; reason: "not_supported" | "not_configured" | "provider_error"; at: string };
export type AdapterResult<T> = ({ available: true; at: string } & T) | AdapterUnavailable;

export type Details = Record<string, string | number | null>;
export type BalanceInfo = { amount: number; currency: string; details?: Details };
/** Spend of a window as the provider states it; "days" are whole UTC days [from, to) inside it. */
export type ExpenseInfo = { from: string; to: string; amount: number; currency: string; days?: Array<{ from: string; to: string; amount: number }> };
export type PlanInfo = {
  kind: "subscription" | "quota"; plan?: string; renewsAt?: string | null;
  quotaTotal?: number | null; quotaUsed?: number | null; unit?: string | null;
};
export type UsageInfo = { files: number; bytes: number | null };

export interface FinanceAdapter {
  /** Stored in provider_finance_accounts.adapter_key. */
  readonly key: string;
  readonly label: string;
  /** Provider registry keys this adapter is compatible with. */
  readonly providerKeys: readonly string[];
  balance?(account: AdapterAccount): Promise<AdapterResult<BalanceInfo>>;
  expenses?(account: AdapterAccount, period: { from: string; to: string }): Promise<AdapterResult<ExpenseInfo>>;
  plan?(account: AdapterAccount): Promise<AdapterResult<PlanInfo>>;
  /** What the website itself recorded as used with the provider. No external request. */
  records?(account: AdapterAccount): Promise<AdapterResult<UsageInfo>>;
}

const now = () => new Date().toISOString();
export const unavailable = (reason: AdapterUnavailable["reason"]): AdapterUnavailable => ({ available: false, reason, at: now() });

async function registered(): Promise<readonly FinanceAdapter[]> {
  return (await import("./providers.server")).FINANCE_ADAPTERS;
}

/**
 * The adapter of an account: the one chosen for it, or — when none was chosen — the single
 * adapter compatible with its provider. A provider with several adapters (Runware Models API and
 * Runware Serverless) needs the choice; without it the account is not connected.
 */
export async function adapterFor(account: Pick<FinanceAccount, "adapterKey" | "providerKey">): Promise<FinanceAdapter | null> {
  const all = await registered();
  if (account.adapterKey) return all.find((a) => a.key === account.adapterKey && a.providerKeys.includes(account.providerKey)) ?? null;
  const fit = all.filter((a) => a.providerKeys.includes(account.providerKey));
  return fit.length === 1 ? (fit[0] ?? null) : null;
}

export async function adapterInfo(): Promise<AdapterInfo[]> {
  return (await registered()).map((a) => ({
    key: a.key, label: a.label, providerKeys: [...a.providerKeys],
    balance: Boolean(a.balance), expenses: Boolean(a.expenses), plan: Boolean(a.plan), records: Boolean(a.records),
  }));
}
