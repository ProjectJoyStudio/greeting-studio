// The common financial provider adapter interface (order 33, stage 1). An adapter reads financial
// information of one account from its provider; several providers may share a compatible adapter.
// NO adapter is registered in this stage: the actual data connections belong to Order 33.1, and an
// account whose source is "automatic" is shown as not connected until an adapter exists for it.
// Adapters read their credentials from server secrets and never return them.
import type { AdapterInfo, FinanceAccount } from "./model";

export type AdapterAccount = Pick<FinanceAccount, "id" | "providerKey" | "serviceName" | "accountRef" | "currency" | "billingUnit" | "billingMethod">;
/** Why information is not available. Never reported as an empty or zero value. */
export type AdapterUnavailable = { available: false; reason: "not_supported" | "not_configured" | "provider_error"; at: string };
export type AdapterResult<T> = ({ available: true; at: string } & T) | AdapterUnavailable;

export type BalanceInfo = { amount: number; currency: string };
export type ExpenseInfo = { from: string; to: string; amount: number; currency: string; entries?: Array<{ label: string; amount: number }> };
export type PlanInfo = {
  kind: "subscription" | "quota"; plan?: string; renewsAt?: string | null;
  quotaTotal?: number | null; quotaUsed?: number | null; unit?: string | null;
};

export interface FinanceAdapter {
  /** Stored in provider_finance_accounts.adapter_key. */
  readonly key: string;
  readonly label: string;
  /** Provider registry keys this adapter is compatible with. */
  readonly providerKeys: readonly string[];
  balance?(account: AdapterAccount): Promise<AdapterResult<BalanceInfo>>;
  expenses?(account: AdapterAccount, period: { from: string; to: string }): Promise<AdapterResult<ExpenseInfo>>;
  plan?(account: AdapterAccount): Promise<AdapterResult<PlanInfo>>;
}

/** Registered adapters. Empty until Order 33.1 connects real provider data. */
export const FINANCE_ADAPTERS: readonly FinanceAdapter[] = [];

export const adapterFor = (account: Pick<FinanceAccount, "adapterKey" | "providerKey">): FinanceAdapter | null =>
  FINANCE_ADAPTERS.find((a) => (account.adapterKey ? a.key === account.adapterKey : a.providerKeys.includes(account.providerKey))) ?? null;

export const adapterInfo = (): AdapterInfo[] =>
  FINANCE_ADAPTERS.map((a) => ({ key: a.key, label: a.label, balance: Boolean(a.balance), expenses: Boolean(a.expenses), plan: Boolean(a.plan) }));
