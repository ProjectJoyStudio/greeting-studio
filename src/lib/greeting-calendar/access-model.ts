// Greeting Calendar access (order 18): browser-safe types. Price, duration and every
// decision about access live in the database; nothing here computes them.

/** The customer's access and the terms that apply to a new activation or renewal now. */
export type CalendarAccess = {
  price: number;
  months: number;
  activatedAt: string | null;
  expiresAt: string | null;
  active: boolean;
  canRenew: boolean;
  autoRenew: boolean;
  /** Automatic renewal is on and the customer's consent covers the current terms. */
  consentValid: boolean;
  renewalError: string | null;
  /** Calendar settings that shape the customer page (order 19). */
  activationsEnabled: boolean;
  messageMax: number;
  maxEvents: number;
};
export type CalendarAccessError = "terms_changed" | "insufficient_credits" | "too_early" | "no_access" | "activations_closed" | "failed";
export type CalendarAccessResult = { ok: true; access: CalendarAccess } | { ok: false; code: CalendarAccessError; access: CalendarAccess | null };
export type CalendarAccessLoad = { ok: true; access: CalendarAccess } | { ok: false };

// ---- Administration: "Access and Renewal" ----
export const ACCESS_VIEWS = ["customers", "transactions", "failed"] as const;
export type AccessView = (typeof ACCESS_VIEWS)[number];
export const ACCESS_FILTERS = ["active", "expired", "auto"] as const;
export type AccessFilter = (typeof ACCESS_FILTERS)[number];

export type AccessStats = {
  active: number; expired: number; auto_renew: number; consent_outdated: number;
  free_activations: number; paid_activations: number; free_renewals: number; paid_renewals: number; failed: number;
  price: number; months: number; version: number; updated_at: string;
};
export type AccessCustomerRow = {
  user_id: string; activated_at: string; expires_at: string; price_credits: number; duration_months: number;
  renewed_at: string | null; auto_renew: boolean; consent_price: number | null; consent_months: number | null; consent_at: string | null;
  renewal_attempt_at: string | null; renewal_failures: number; renewal_error: string | null;
};
export type AccessTransactionRow = {
  id: string; user_id: string; amount: number; bucket: string; balance_after: number; created_at: string; reference_id: string | null;
  metadata: { period_kind?: string; initiated_by?: string; months?: number } | null;
};
export type AccessFailureRow = {
  id: string; user_id: string; kind: string; initiated_by: string; failure_reason: string | null; attempts: number;
  price_credits: number; duration_months: number; created_at: string; updated_at: string;
};
export const TERMS_PRICE_MAX = 100000;
export const TERMS_MONTHS_MAX = 120;
