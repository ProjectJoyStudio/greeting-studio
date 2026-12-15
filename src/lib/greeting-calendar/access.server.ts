// Greeting Calendar access (order 18), server side. Activation, renewal and the
// automatic-renewal consent are decided and recorded by service-only database
// functions (price locked there, one deduction per request key); this file only
// passes the signed-in customer's id and the terms they were shown. The admin
// reads below run with server rights after requireAccessAdmin.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { CAL_PAGE_SIZE, type CalPage } from "./admin-model";
import type {
  AccessCustomerRow, AccessFailureRow, AccessFilter, AccessStats, AccessTransactionRow, CalendarAccess, CalendarAccessError, CalendarAccessResult,
} from "./access-model";

type State = {
  price: number; months: number; activated_at: string | null; expires_at: string | null; active: boolean; can_renew: boolean;
  auto_renew: boolean; consent_valid: boolean; renewal_error: string | null;
  activations_enabled: boolean; message_max: number; max_events: number;
};
type Outcome = { ok: boolean; error?: string };
// The database arguments are nullable; the generated types call them plain values.
const orNull = <T,>(value: T | null) => value as unknown as T;

export async function calendarAccess(userId: string): Promise<CalendarAccess> {
  const { data, error } = await supabaseAdmin.rpc("greeting_calendar_access_state", { _user: userId });
  if (error || !data) throw new Error("access_unavailable");
  const s = data as unknown as State;
  return {
    price: s.price, months: s.months, activatedAt: s.activated_at, expiresAt: s.expires_at, active: s.active, canRenew: s.can_renew,
    autoRenew: s.auto_renew, consentValid: s.consent_valid, renewalError: s.renewal_error,
    activationsEnabled: s.activations_enabled, messageMax: s.message_max, maxEvents: s.max_events,
  };
}

/** The customer's access; a consented automatic renewal that is due is carried out first. */
export async function loadCalendarAccess(userId: string): Promise<CalendarAccess> {
  const due = await supabaseAdmin.rpc("greeting_calendar_access_renew_due", { _limit: 1, _user: userId });
  if (due.error) console.error("Greeting Calendar: automatic access renewal could not run.", due.error.message);
  return calendarAccess(userId);
}

const ERRORS: readonly CalendarAccessError[] = ["terms_changed", "insufficient_credits", "too_early", "no_access", "activations_closed"];
async function answer(userId: string, call: { data: unknown; error: unknown }): Promise<CalendarAccessResult> {
  const outcome = call.error ? null : (call.data as Outcome | null);
  const access = await calendarAccess(userId).catch(() => null);
  if (outcome?.ok && access) return { ok: true, access };
  const code = ERRORS.find((e) => e === outcome?.error) ?? "failed";
  return { ok: false, code, access };
}

export async function activateCalendarAccess(userId: string, price: number, months: number, key: string): Promise<CalendarAccessResult> {
  return answer(userId, await supabaseAdmin.rpc("greeting_calendar_access_grant", {
    _user: userId, _by: "customer", _quoted_price: price, _quoted_months: months, _key: key,
  }));
}

export async function setCalendarAutoRenew(userId: string, enabled: boolean, price: number | null, months: number | null): Promise<CalendarAccessResult> {
  return answer(userId, await supabaseAdmin.rpc("greeting_calendar_access_set_auto_renew", {
    _user: userId, _enabled: enabled, _quoted_price: orNull(price), _quoted_months: orNull(months),
  }));
}

// ---- Administration (Admin and Super Admin only: prices and credit transactions) ----
export async function requireAccessAdmin(userId: string): Promise<void> {
  const { data, error } = await supabaseAdmin.rpc("is_full_admin", { _user_id: userId });
  if (error) throw new Error("unavailable");
  if (data !== true) throw new Error("forbidden");
}

export async function accessStats(): Promise<AccessStats> {
  const { data, error } = await supabaseAdmin.rpc("greeting_calendar_access_admin_stats");
  if (error || !data) throw new Error("unavailable");
  return data as unknown as AccessStats;
}

type Paged = { data: unknown[] | null; error: { code?: string } | null; count: number | null };
async function paged<T>(query: PromiseLike<Paged>, page: number): Promise<CalPage<T>> {
  const { data, error, count } = await query;
  // A page past the end is an empty page, not an error.
  if (error && error.code !== "PGRST103") throw new Error("unavailable");
  return { rows: (data ?? []) as T[], total: count ?? 0, page, pageSize: CAL_PAGE_SIZE };
}
const span = (page: number): [number, number] => [(page - 1) * CAL_PAGE_SIZE, page * CAL_PAGE_SIZE - 1];

export async function listAccessCustomers(filter: AccessFilter | null, page: number): Promise<CalPage<AccessCustomerRow>> {
  const now = new Date().toISOString();
  let query = supabaseAdmin.from("greeting_calendar_access")
    .select("user_id, activated_at, expires_at, price_credits, duration_months, renewed_at, auto_renew, consent_price, consent_months, consent_at, renewal_attempt_at, renewal_failures, renewal_error", { count: "exact" });
  if (filter === "active") query = query.gt("expires_at", now);
  if (filter === "expired") query = query.lte("expires_at", now);
  if (filter === "auto") query = query.eq("auto_renew", true);
  return paged(query.order("expires_at").order("user_id").range(...span(page)), page);
}

/** Calendar access deductions, read from the site's own credit transaction history. */
export async function listAccessTransactions(page: number): Promise<CalPage<AccessTransactionRow>> {
  return paged(supabaseAdmin.from("credit_transactions")
    .select("id, user_id, amount, bucket, balance_after, created_at, reference_id, metadata", { count: "exact" })
    .eq("source", "greeting_calendar_access").order("created_at", { ascending: false }).order("id").range(...span(page)), page);
}

export async function listAccessFailures(page: number): Promise<CalPage<AccessFailureRow>> {
  return paged(supabaseAdmin.from("greeting_calendar_access_periods")
    .select("id, user_id, kind, initiated_by, failure_reason, attempts, price_credits, duration_months, created_at, updated_at", { count: "exact" })
    .eq("status", "failed").order("updated_at", { ascending: false }).order("id").range(...span(page)), page);
}
