// Provider Finance Management, server side (orders 33 and 33.1). Reached only through
// admin.functions.ts after the caller's rights were checked. The tables are closed to browsers, so
// reads use server rights; every write goes through a database function that checks the
// administrator again and writes the audit record. Reading and recording by hand never contact a
// provider: only sync.server.ts does, and only when the database allows it.
import { adapterFor, adapterInfo } from "./adapters.server";
import {
  BILLING_METHODS, DATA_SOURCES, EXPENSE_BASES, FINANCE_MANAGE_PERMISSION, FINANCE_PERMISSIONS, FINANCE_VIEW_PERMISSION, NO_FINANCE_RIGHTS, READING_KINDS,
  SYNC_STATUSES, TOPUP_PAGE, connectionSchema, identitySchema, periodBounds, providerKeyOf, settingsSchema,
  type BillingMethod, type CalcInfo, type DataSource, type ExpenseBasis, type ExpensePeriod, type ExpenseReport, type ExpenseRow, type ExpenseSummary,
  type FinanceAccount, type FinanceAdjustment, type FinanceConfirmation, type FinanceData, type FinanceEntry, type FinanceEntryResult, type FinanceGrantRow,
  type FinanceLedger, type FinancePermission, type FinanceReading, type FinanceRights, type FinanceSaveResult, type FinanceTopUp, type FinanceTopUpPage,
  type ReadingKind, type SyncState, type SyncStatus,
} from "./model";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;
async function service(): Promise<Loose> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

const SAVE_CODES = ["forbidden", "invalid", "conflict", "duplicate", "not_found"] as const;

// ---- Rights ----
/** Super Admin: everything. An Admin: only what the Super Admin granted. Editors and customers: nothing. Unreadable rights are no rights. */
export async function financeRights(userId: string): Promise<FinanceRights> {
  try {
    const { staffStanding } = await import("@/lib/admin/generators/permissions.server");
    const standing = await staffStanding(userId);
    if (standing.superAdmin) return { view: true, manage: true, superAdmin: true };
    if (standing.role !== "admin") return NO_FINANCE_RIGHTS;
    const manage = standing.permissions.includes(FINANCE_MANAGE_PERMISSION);
    return { view: manage || standing.permissions.includes(FINANCE_VIEW_PERMISSION), manage, superAdmin: false };
  } catch (err) {
    console.error("Provider finance rights could not be read; nothing is allowed.", err);
    return NO_FINANCE_RIGHTS;
  }
}
export async function requireFinance(userId: string, need: "view" | "manage" | "superAdmin"): Promise<FinanceRights> {
  const rights = await financeRights(userId);
  if (!rights[need]) throw new Error("forbidden");
  return rights;
}

export async function listFinanceGrants(): Promise<FinanceGrantRow[]> {
  const { listStaffGrants } = await import("@/lib/admin/generators/permissions.server");
  const rows = await listStaffGrants(FINANCE_PERMISSIONS);
  return rows.filter((r) => r.role === "admin").map((r) => ({
    userId: r.userId, email: r.email, view: r.permissions.includes(FINANCE_VIEW_PERMISSION), manage: r.permissions.includes(FINANCE_MANAGE_PERMISSION),
  }));
}
/** Financial permissions go to Admins only; an Editor is refused here as well as in the database check. */
export async function setFinanceGrant(actor: string, userId: string, permission: FinancePermission, grant: boolean): Promise<void> {
  if (grant) {
    const db = await service();
    const held = await db.rpc("has_role", { _user_id: userId, _role: "admin" });
    if (held.error || held.data !== true) throw new Error("not_admin");
  }
  const { setStaffGrant } = await import("@/lib/admin/generators/permissions.server");
  await setStaffGrant(actor, userId, permission, grant, "provider_finance");
}

// ---- Reading ----
const text = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
/** A recorded number, or null. A missing value never becomes 0. */
const amount = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | null => (typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : null);

function readingRow(row: Record<string, unknown>): FinanceReading | null {
  const kind = oneOf<ReadingKind>(READING_KINDS, row["kind"]);
  const observedAt = text(row["observed_at"]);
  if (!kind || !observedAt) return null;
  // Only plain recorded values (a plan name, a quota, a renewal date) are passed on.
  const raw = row["details"];
  const details: Record<string, string | number | null> = {};
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof value === "string" || (typeof value === "number" && Number.isFinite(value)) || value === null) details[key] = value;
    }
  }
  return {
    kind, amount: amount(row["amount"]), currency: text(row["currency"]), unit: text(row["unit"]), details,
    observedAt, source: text(row["source"]),
  };
}
function accountRow(row: Record<string, unknown>): FinanceAccount | null {
  const billingMethod = oneOf<BillingMethod>(BILLING_METHODS, row["billing_method"]);
  const dataSource = oneOf<DataSource>(DATA_SOURCES, row["data_source"]);
  const id = text(row["id"]);
  if (!id || !billingMethod || !dataSource) return null;
  const readings = Array.isArray(row["readings"]) ? (row["readings"] as Array<Record<string, unknown>>) : [];
  return {
    id, providerKey: String(row["provider_key"]), providerName: String(row["provider_name"]), serviceName: String(row["service_name"]),
    dashboardUrl: text(row["dashboard_url"]), accountRef: text(row["account_ref"]), currency: String(row["currency"]),
    billingUnit: String(row["billing_unit"]), billingMethod, dataSource, adapterKey: text(row["adapter_key"]),
    referenceAmount: amount(row["reference_amount"]), warningPercent: Number(row["warning_percent"]), urgentPercent: Number(row["urgent_percent"]),
    refreshMinutes: Number(row["refresh_minutes"]), monitoring: row["monitoring"] === true, version: Number(row["version"]),
    updatedAt: String(row["updated_at"]), ratePerSecond: amount(row["rate_per_second"]),
    readings: readings.map(readingRow).filter((r): r is FinanceReading => r !== null),
    syncEnabled: row["sync_enabled"] === true, receivesOperations: row["receives_operations"] === true, sync: null, calculated: null, usage: null,
  };
}

/** A count the database returned; a missing count is 0 entries, which is a fact, not a balance. */
const count = (v: unknown): number => amount(v) ?? 0;
function calcRow(row: Record<string, unknown>): CalcInfo | null {
  const baseKind = row["base_kind"] === "manual" || row["base_kind"] === "reported" ? row["base_kind"] : null;
  const baseAmount = amount(row["base_amount"]);
  const total = amount(row["amount"]);
  const baseAt = text(row["base_at"]);
  if (!baseKind || baseAmount === null || total === null || !baseAt) return null;
  return {
    baseKind, baseAmount, baseAt, linked: row["linked"] === true,
    topups: count(row["topups"]), topupsCount: count(row["topups_count"]), topupsOther: count(row["topups_other"]),
    adjustments: count(row["adjustments"]), adjustmentsCount: count(row["adjustments_count"]),
    summaries: count(row["summaries"]), summariesCount: count(row["summaries_count"]), summariesOther: count(row["summaries_other"]),
    operations: count(row["operations"]), operationsCount: count(row["operations_count"]), estimatedCount: count(row["estimated_count"]),
    unknownCount: count(row["unknown_count"]), otherCount: count(row["other_count"]), amount: total,
  };
}
function syncRow(row: Record<string, unknown>): SyncState {
  return {
    status: oneOf<SyncStatus>(SYNC_STATUSES, row["status"]) ?? "never",
    lastAttemptAt: text(row["last_attempt_at"]), lastSuccessAt: text(row["last_success_at"]), lastErrorAt: text(row["last_error_at"]),
    lastErrorCode: text(row["last_error_code"]), errorsTotal: count(row["errors_total"]), nextRetryAt: text(row["next_retry_at"]),
  };
}

/**
 * Which provider each generator key belongs to, from the website's generator registry and the
 * marking engines. The database uses it to attach existing cost records to a provider; a key it
 * does not find stays without a provider and is shown as not attributed.
 */
export async function engineProviders(): Promise<Record<string, string>> {
  const map: Record<string, string> = {};
  const { allGenerators } = await import("@/lib/admin/generators/registry");
  for (const g of allGenerators()) map[g.key] = g.provider;
  const { MARKING_ENGINES } = await import("@/lib/content-marking/registry");
  for (const e of MARKING_ENGINES) if (e.provider) map[`marking:${e.id}`] = e.provider;
  return map;
}

/** Providers the website already knows: the ones its code calls and the ones registered in generator management. */
async function knownProviders(db: Loose): Promise<string[]> {
  const { PROVIDERS } = await import("@/lib/admin/generators/catalog");
  const names = new Set<string>(PROVIDERS.map((p) => p.id));
  const custom = await db.from("generator_custom_models").select("provider").limit(1000);
  if (!custom.error) for (const row of (custom.data ?? []) as Array<{ provider: string | null }>) if (row.provider) names.add(row.provider);
  return [...names].sort((a, b) => a.localeCompare(b));
}

export async function financeData(): Promise<FinanceData> {
  const db = await service();
  const now = new Date().toISOString();
  const [overview, calculated, sync, config] = await Promise.all([
    db.rpc("provider_finance_overview"),
    db.rpc("provider_finance_calculated", { p_engines: await engineProviders() }),
    db.from("provider_finance_sync").select("account_id, status, last_attempt_at, last_success_at, last_error_at, last_error_code, errors_total, next_retry_at").limit(1000),
    db.from("provider_finance_sync_config").select("enabled").eq("id", true).maybeSingle(),
  ]);
  if (overview.error || !Array.isArray(overview.data)) {
    console.error("Provider finance accounts could not be read.", overview.error);
    throw new Error("unavailable");
  }
  // A calculation or a state that cannot be read leaves the page without it; it is never replaced by a figure.
  if (calculated.error) console.error("Provider finance: calculated balances could not be read.", calculated.error);
  if (sync.error) console.error("Provider finance: the synchronization state could not be read.", sync.error);
  const accounts = (overview.data as Array<Record<string, unknown>>).map(accountRow).filter((a): a is FinanceAccount => a !== null);
  const calcRows = Array.isArray(calculated.data) ? (calculated.data as Array<Record<string, unknown>>) : [];
  const syncRows = Array.isArray(sync.data) ? (sync.data as Array<Record<string, unknown>>) : [];
  for (const account of accounts) {
    const calc = calcRows.find((r) => r["account_id"] === account.id);
    account.calculated = calc ? calcRow(calc) : null;
    const state = syncRows.find((r) => r["account_id"] === account.id);
    account.sync = state ? syncRow(state) : null;
    // The calculated balance is worked out on every read, so it is always as current as its parts.
    account.readings = account.readings.filter((r) => r.kind !== "calculated");
    if (account.calculated) {
      account.readings.push({
        kind: "calculated", amount: account.calculated.amount, currency: account.currency, unit: null, details: {},
        observedAt: now, source: "calculated",
      });
    }
    const adapter = await adapterFor(account);
    if (adapter?.records) {
      const usage = await adapter.records(account);
      account.usage = usage.available ? { files: usage.files, bytes: usage.bytes } : null;
    }
  }
  return {
    accounts, knownProviders: await knownProviders(db), adapters: await adapterInfo(), now,
    syncEnabled: (config.data as { enabled?: boolean } | null)?.enabled === true,
  };
}

// ---- Expenses: the website's existing cost records, grouped in the database ----
function expenseRow(row: Record<string, unknown>): ExpenseRow | null {
  const basis = oneOf<ExpenseBasis>(EXPENSE_BASES, row["basis"]);
  if (!basis) return null;
  return {
    accountId: text(row["account_id"]), providerKey: String(row["provider_key"] ?? ""), service: String(row["service"] ?? ""),
    product: String(row["product"] ?? ""), source: String(row["source"] ?? ""), basis, currency: text(row["currency"]), unit: text(row["unit"]),
    covered: row["covered"] === true, operations: count(row["operations"]), amount: amount(row["amount"]), quantity: amount(row["quantity"]),
  };
}
function summaryRow(row: Record<string, unknown>): ExpenseSummary | null {
  const value = amount(row["amount"]);
  const id = text(row["id"]);
  const source = row["source"] === "provider" || row["source"] === "manual" ? row["source"] : null;
  if (!id || value === null || !source) return null;
  return {
    id, accountId: String(row["account_id"]), from: String(row["period_from"]), to: String(row["period_to"]), amount: value,
    currency: String(row["currency"]), source, reference: text(row["reference"]), note: text(row["note"]), createdAt: String(row["created_at"]),
  };
}
export async function financeExpenses(period: ExpensePeriod): Promise<ExpenseReport> {
  const db = await service();
  const bounds = periodBounds(period, new Date().toISOString());
  const { data, error } = await db.rpc("provider_finance_expenses", { p_from: bounds.from, p_to: bounds.to, p_engines: await engineProviders() });
  if (error || !data) {
    console.error("Provider finance expenses could not be read.", error);
    throw new Error("unavailable");
  }
  const rows = Array.isArray(data.rows) ? (data.rows as Array<Record<string, unknown>>) : [];
  const summaries = Array.isArray(data.summaries) ? (data.summaries as Array<Record<string, unknown>>) : [];
  return {
    rows: rows.map(expenseRow).filter((r): r is ExpenseRow => r !== null),
    summaries: summaries.map(summaryRow).filter((r): r is ExpenseSummary => r !== null),
    from: bounds.from, to: bounds.to,
  };
}

// ---- Top-up history and the history of one account ----
function topUpRow(row: Record<string, unknown>): FinanceTopUp | null {
  const value = amount(row["amount"]);
  const id = text(row["id"]);
  if (!id || value === null) return null;
  return {
    id, accountId: String(row["account_id"]), amount: value, currency: String(row["currency"]), occurredAt: String(row["occurred_at"]),
    transactionRef: String(row["transaction_ref"]), receiptRef: text(row["receipt_ref"]), note: text(row["note"]), createdAt: String(row["created_at"]),
    cancelledAt: text(row["cancelled_at"]), cancelReason: text(row["cancel_reason"]),
  };
}
/** Newest first, one page at a time; "before" is the time of the last row already shown. */
export async function listTopUps(accountId: string | null, before: string | null): Promise<FinanceTopUpPage> {
  const db = await service();
  let query = db.from("provider_finance_topups")
    .select("id, account_id, amount, currency, occurred_at, transaction_ref, receipt_ref, note, created_at, cancelled_at, cancel_reason")
    .order("occurred_at", { ascending: false }).order("id", { ascending: false }).limit(TOPUP_PAGE + 1);
  if (accountId) query = query.eq("account_id", accountId);
  if (before) query = query.lt("occurred_at", before);
  const { data, error } = await query;
  if (error) {
    console.error("Provider finance top-ups could not be read.", error);
    throw new Error("unavailable");
  }
  const rows = ((data ?? []) as Array<Record<string, unknown>>).map(topUpRow).filter((r): r is FinanceTopUp => r !== null);
  return { rows: rows.slice(0, TOPUP_PAGE), more: rows.length > TOPUP_PAGE };
}
/** Corrections and confirmed balances of one account, newest first: the history behind its calculated balance. */
export async function accountLedger(accountId: string): Promise<FinanceLedger> {
  const db = await service();
  const [adjustments, confirmations] = await Promise.all([
    db.from("provider_finance_adjustments").select("id, account_id, amount, currency, reason, effective_at, created_at")
      .eq("account_id", accountId).order("effective_at", { ascending: false }).limit(100),
    db.from("provider_finance_readings").select("amount, currency, observed_at, details")
      .eq("account_id", accountId).eq("kind", "manual").order("observed_at", { ascending: false }).limit(50),
  ]);
  if (adjustments.error || confirmations.error) {
    console.error("Provider finance history could not be read.", adjustments.error ?? confirmations.error);
    throw new Error("unavailable");
  }
  return {
    adjustments: ((adjustments.data ?? []) as Array<Record<string, unknown>>).flatMap((row): FinanceAdjustment[] => {
      const value = amount(row["amount"]);
      return value === null ? [] : [{
        id: String(row["id"]), accountId: String(row["account_id"]), amount: value, currency: String(row["currency"]),
        reason: String(row["reason"]), effectiveAt: String(row["effective_at"]), createdAt: String(row["created_at"]),
      }];
    }),
    confirmations: ((confirmations.data ?? []) as Array<Record<string, unknown>>).flatMap((row): FinanceConfirmation[] => {
      const value = amount(row["amount"]);
      const details = row["details"] as Record<string, unknown> | null;
      return value === null ? [] : [{ amount: value, currency: text(row["currency"]), observedAt: String(row["observed_at"]), note: text(details?.["note"]) }];
    }),
  };
}

// ---- Recording by hand. No provider is contacted and no payment is started. ----
const ENTRY_CODES = ["forbidden", "invalid", "duplicate", "not_found"] as const;
export async function recordFinanceEntry(actor: string, entry: FinanceEntry): Promise<FinanceEntryResult> {
  const db = await service();
  const call = entry.type === "balance"
    ? db.rpc("provider_finance_balance_confirm", { p_actor: actor, p_account: entry.value.accountId, p_amount: entry.value.amount, p_observed_at: entry.value.observedAt, p_note: entry.value.note })
    : entry.type === "topup"
      ? db.rpc("provider_finance_topup_record", {
          p_actor: actor, p_account: entry.value.accountId, p_amount: entry.value.amount, p_currency: entry.value.currency, p_occurred_at: entry.value.occurredAt,
          p_transaction_ref: entry.value.transactionRef, p_receipt_ref: entry.value.receiptRef, p_note: entry.value.note,
        })
      : entry.type === "adjustment"
        ? db.rpc("provider_finance_adjustment_record", { p_actor: actor, p_account: entry.value.accountId, p_amount: entry.value.amount, p_reason: entry.value.reason, p_effective_at: entry.value.effectiveAt })
        : entry.type === "summary"
          ? db.rpc("provider_finance_summary_record", {
              p_actor: actor, p_account: entry.value.accountId, p_from: entry.value.from, p_to: entry.value.to, p_amount: entry.value.amount,
              p_currency: entry.value.currency, p_reference: entry.value.reference, p_note: entry.value.note,
            })
          : db.rpc("provider_finance_entry_cancel", { p_actor: actor, p_kind: entry.value.kind, p_id: entry.value.id, p_reason: entry.value.reason });
  const { data, error } = await call;
  if (error || !data) {
    console.error("A provider finance entry could not be recorded.", error);
    return { ok: false, code: "failed" };
  }
  if (data.ok === true) return { ok: true, id: String(data.id) };
  return { ok: false, code: oneOf(ENTRY_CODES, data.error) ?? "failed" };
}

/** Chooses the adapter of an account and whether the website's operations are charged to it. */
export async function saveFinanceConnection(actor: string, value: unknown): Promise<FinanceSaveResult> {
  const checked = connectionSchema.safeParse(value);
  if (!checked.success) return { ok: false, code: "invalid" };
  const db = await service();
  if (checked.data.adapterKey) {
    // Only a registered adapter that is compatible with the account's provider can be chosen.
    const found = await db.from("provider_finance_accounts").select("provider_key").eq("id", checked.data.id).maybeSingle();
    const providerKey = (found.data as { provider_key?: string } | null)?.provider_key;
    if (!providerKey) return { ok: false, code: "not_found" };
    if (!(await adapterFor({ adapterKey: checked.data.adapterKey, providerKey }))) return { ok: false, code: "invalid" };
  }
  const { data, error } = await db.rpc("provider_finance_connection_save", {
    p_actor: actor, p_id: checked.data.id, p_adapter_key: checked.data.adapterKey, p_receives: checked.data.receivesOperations,
    p_expected_version: checked.data.expectedVersion,
  });
  if (error || !data) {
    console.error("A provider finance connection could not be saved.", error);
    return { ok: false, code: "failed" };
  }
  if (data.ok === true) return { ok: true, id: String(data.id), version: Number(data.version) };
  return { ok: false, code: oneOf(SAVE_CODES, data.error) ?? "failed" };
}

/** Switches the provider updates of one account on or off. Checked again and audited in the database. */
export async function saveFinanceSync(actor: string, id: string, enabled: boolean, expectedVersion: number): Promise<FinanceSaveResult> {
  const db = await service();
  const { data, error } = await db.rpc("provider_finance_sync_set", { p_actor: actor, p_id: id, p_enabled: enabled, p_expected_version: expectedVersion });
  if (error || !data) {
    console.error("The provider updates of a finance account could not be switched.", error);
    return { ok: false, code: "failed" };
  }
  if (data.ok === true) return { ok: true, id: String(data.id), version: Number(data.version) };
  return { ok: false, code: oneOf(SAVE_CODES, data.error) ?? "failed" };
}

// ---- Saving ----
/** Creates an account or saves one part of it. The reference amount is only a setting: no top-up and no balance is written. */
export async function saveFinanceAccount(actor: string, id: string | null, part: "identity" | "settings", value: unknown, expectedVersion: number): Promise<FinanceSaveResult> {
  let payload: Record<string, unknown>;
  if (part === "identity") {
    const checked = identitySchema.safeParse(value);
    if (!checked.success) return { ok: false, code: "invalid" };
    payload = { ...checked.data };
    if (id === null) {
      const providerKey = providerKeyOf(checked.data.providerName);
      if (!providerKey) return { ok: false, code: "invalid" };
      payload["providerKey"] = providerKey;
    }
  } else {
    const checked = settingsSchema.safeParse(value);
    if (!checked.success || id === null) return { ok: false, code: "invalid" };
    const { ratePerSecond, ...rest } = checked.data;
    payload = { ...rest, ...(ratePerSecond === undefined ? {} : { ratePerSecond }) };
  }
  const db = await service();
  const { data, error } = await db.rpc("provider_finance_account_save", {
    p_actor: actor, p_id: id, p_part: part, p_value: payload, p_expected_version: expectedVersion,
  });
  if (error || !data) {
    console.error("A provider finance account could not be saved.", error);
    return { ok: false, code: "failed" };
  }
  if (data.ok === true) return { ok: true, id: String(data.id), version: Number(data.version) };
  const code = oneOf(SAVE_CODES, data.error);
  return { ok: false, code: code ?? "failed" };
}
