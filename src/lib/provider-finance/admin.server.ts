// Provider Finance Management, server side (order 33, stage 1). Reached only through
// admin.functions.ts after the caller's rights were checked. The tables are closed to browsers, so
// reads use server rights; every write goes through provider_finance_account_save, which checks the
// administrator again and writes the audit record. No provider is contacted and no secret is read.
import { adapterInfo } from "./adapters.server";
import {
  BILLING_METHODS, DATA_SOURCES, FINANCE_MANAGE_PERMISSION, FINANCE_PERMISSIONS, FINANCE_VIEW_PERMISSION, NO_FINANCE_RIGHTS, READING_KINDS,
  identitySchema, providerKeyOf, settingsSchema,
  type BillingMethod, type DataSource, type FinanceAccount, type FinanceData, type FinanceGrantRow, type FinancePermission, type FinanceReading,
  type FinanceRights, type FinanceSaveResult, type ReadingKind,
} from "./model";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;
async function service(): Promise<Loose> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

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
    updatedAt: String(row["updated_at"]),
    readings: readings.map(readingRow).filter((r): r is FinanceReading => r !== null),
  };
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
  const { data, error } = await db.rpc("provider_finance_overview");
  if (error || !Array.isArray(data)) {
    console.error("Provider finance accounts could not be read.", error);
    throw new Error("unavailable");
  }
  return {
    accounts: (data as Array<Record<string, unknown>>).map(accountRow).filter((a): a is FinanceAccount => a !== null),
    knownProviders: await knownProviders(db),
    adapters: adapterInfo(),
    now: new Date().toISOString(),
  };
}

// ---- Saving ----
const SAVE_CODES = ["forbidden", "invalid", "conflict", "duplicate", "not_found"] as const;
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
    payload = { ...checked.data };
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
