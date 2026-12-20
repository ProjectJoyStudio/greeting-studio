// Project Joy Accounting, server side (Order 35). Reached only through accounting.functions.ts. The
// tables are closed to browsers; rights are read from the database on every request, so a revoked
// right stops working at once. Every change goes through a database function that checks the caller
// again and writes the action history in the same transaction.
import {
  CATEGORY_KINDS, EMPTY_TAX, NO_ACCOUNTING_RIGHTS, VAT_STATUSES, hasAccounting, inAccounting, isAccountingPermission,
  type AccessRow, type AccountingCategory, type AccountingDepartment, type AccountingHome, type AccountingPermission, type AccountingRights,
  type AccountingSave, type AccountingSettings, type AccountingSettingsData, type AccountingSource, type AccountingTax,
  type CategoryKind, type FoundUser, type ProviderAccountChoice,
} from "./model";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;
async function service(): Promise<Loose> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

const text = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const whole = (v: unknown): number => (typeof v === "number" && Number.isInteger(v) ? v : 0);
const permissionsOf = (v: unknown): AccountingPermission[] => (Array.isArray(v) ? v.filter(isAccountingPermission) : []);

// ---- Rights ----
/** The caller's rights, fresh from the database. The Super Admin holds everything; unreadable rights are no rights. */
export async function accountingRights(userId: string): Promise<AccountingRights> {
  const db = await service();
  const { data, error } = await db.rpc("accounting_rights", { p_user: userId });
  if (error || !data || typeof data !== "object") throw new Error("rights_unavailable");
  const row = data as Record<string, unknown>;
  return { superAdmin: row["superAdmin"] === true, permissions: permissionsOf(row["permissions"]) };
}
/** Rights for showing or hiding the entry; never throws. */
export async function myAccountingRights(userId: string): Promise<AccountingRights> {
  try { return await accountingRights(userId); } catch (err) {
    console.error("Accounting rights could not be read; nothing is allowed.", err);
    return NO_ACCOUNTING_RIGHTS;
  }
}
/** `any` = may open the section; `superAdmin` = access management. Throws "forbidden" otherwise. */
export async function requireAccounting(userId: string, need: AccountingPermission | "any" | "superAdmin"): Promise<AccountingRights> {
  const rights = await accountingRights(userId);
  const allowed = need === "superAdmin" ? rights.superAdmin : need === "any" ? inAccounting(rights) : hasAccounting(rights, need);
  if (!allowed) throw new Error("forbidden");
  return rights;
}

// ---- Reading ----
function taxOf(raw: unknown): AccountingTax {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return EMPTY_TAX;
  const row = raw as Record<string, unknown>;
  const status = text(row["vatStatus"]);
  return {
    country: text(row["country"]), taxNumber: text(row["taxNumber"]), vatNumber: text(row["vatNumber"]),
    vatStatus: VAT_STATUSES.find((s) => s === status) ?? null, note: text(row["note"]),
  };
}
async function readSettings(db: Loose): Promise<AccountingSettings> {
  const { data, error } = await db.from("accounting_settings")
    .select("reporting_currency, time_zone, fiscal_year_start_month, tax, imports_enabled, version, document_limit_mb, antivirus_enabled").eq("id", true).maybeSingle();
  if (error || !data) throw new Error("unavailable");
  const month = data.fiscal_year_start_month;
  return {
    reportingCurrency: String(data.reporting_currency), timeZone: String(data.time_zone),
    fiscalYearStartMonth: typeof month === "number" && month >= 1 && month <= 12 ? month : null,
    tax: taxOf(data.tax), importsEnabled: data.imports_enabled === true, version: whole(data.version),
    documentMaxMb: whole(data.document_limit_mb) > 0 ? whole(data.document_limit_mb) : null,
    antivirusEnabled: data.antivirus_enabled === true,
  };
}

/** The accounting settings, for the server parts that put reports together. */
export async function readAccountingSettings(): Promise<AccountingSettings> {
  return readSettings(await service());
}

export async function accountingHome(rights: AccountingRights): Promise<AccountingHome> {
  const settings = await readSettings(await service());
  return { rights, reportingCurrency: settings.reportingCurrency, timeZone: settings.timeZone };
}

export async function accountingSettingsData(rights: AccountingRights): Promise<AccountingSettingsData> {
  const db = await service();
  const [settings, categories, sources, accounts, departments] = await Promise.all([
    readSettings(db),
    db.from("accounting_categories").select("id, kind, name, active, version").order("kind").order("name").order("id").limit(1000),
    db.from("accounting_sources").select("id, source_type, name, provider_account_id, external_ref, active, version")
      .order("source_type").order("name").order("id").limit(1000),
    // The existing Provider Finance accounts, by their own identifiers: no second provider list.
    db.from("provider_finance_accounts").select("id, provider_name, service_name").order("provider_name").order("service_name").limit(500),
    db.from("accounting_departments").select("id, name, active, version").order("name").order("id").limit(500),
  ]);
  if (categories.error || sources.error || accounts.error || departments.error) throw new Error("unavailable");
  const kindOf = (v: unknown): CategoryKind | null => CATEGORY_KINDS.find((k) => k === v) ?? null;
  const categoryRows: AccountingCategory[] = [];
  for (const row of (categories.data ?? []) as Record<string, unknown>[]) {
    const kind = kindOf(row["kind"]);
    if (kind) categoryRows.push({ id: String(row["id"]), kind, name: String(row["name"]), active: row["active"] === true, version: whole(row["version"]) });
  }
  const sourceRows: AccountingSource[] = ((sources.data ?? []) as Record<string, unknown>[]).map((row) => ({
    id: String(row["id"]), sourceType: String(row["source_type"]), name: String(row["name"]),
    providerAccountId: text(row["provider_account_id"]), externalRef: text(row["external_ref"]),
    active: row["active"] === true, version: whole(row["version"]),
  }));
  const providerAccounts: ProviderAccountChoice[] = ((accounts.data ?? []) as Record<string, unknown>[]).map((row) => ({
    id: String(row["id"]), label: `${String(row["provider_name"])} — ${String(row["service_name"])}`,
  }));
  const departmentRows: AccountingDepartment[] = ((departments.data ?? []) as Record<string, unknown>[]).map((row) => ({
    id: String(row["id"]), name: String(row["name"]), active: row["active"] === true, version: whole(row["version"]),
  }));
  return { rights, settings, categories: categoryRows, sources: sourceRows, providerAccounts, departments: departmentRows };
}

// ---- Changes ----
/** The database's answer in the page's shape; anything unexpected is a failure, never a success. */
function saved(result: { data: unknown; error: unknown }): AccountingSave {
  if (result.error || !result.data || typeof result.data !== "object") return { ok: false, code: "failed" };
  const row = result.data as Record<string, unknown>;
  if (row["ok"] === true) return { ok: true };
  return { ok: false, code: text(row["error"]) ?? "failed" };
}

export async function saveAccountingSettings(actor: string, value: {
  reportingCurrency: string; timeZone: string; fiscalYearStartMonth: number | null; tax: AccountingTax; expectedVersion: number;
}): Promise<AccountingSave> {
  const db = await service();
  return saved(await db.rpc("accounting_settings_save", {
    p_actor: actor,
    p_value: { reportingCurrency: value.reportingCurrency, timeZone: value.timeZone, fiscalYearStartMonth: value.fiscalYearStartMonth, tax: value.tax },
    p_expected_version: value.expectedVersion,
  }));
}
export async function saveAccountingCategory(actor: string, value: {
  id: string | null; kind: CategoryKind; name: string; active: boolean; expectedVersion: number;
}): Promise<AccountingSave> {
  const db = await service();
  return saved(await db.rpc("accounting_category_save", {
    p_actor: actor, p_id: value.id, p_value: { kind: value.kind, name: value.name, active: value.active }, p_expected_version: value.expectedVersion,
  }));
}
export async function saveAccountingDepartment(actor: string, value: {
  id: string | null; name: string; active: boolean; expectedVersion: number;
}): Promise<AccountingSave> {
  const db = await service();
  return saved(await db.rpc("accounting_department_save", {
    p_actor: actor, p_id: value.id, p_value: { name: value.name, active: value.active }, p_expected_version: value.expectedVersion,
  }));
}
export async function saveAccountingSource(actor: string, value: {
  id: string | null; sourceType: string; name: string; providerAccountId: string | null; externalRef: string | null; active: boolean; expectedVersion: number;
}): Promise<AccountingSave> {
  const db = await service();
  return saved(await db.rpc("accounting_source_save", {
    p_actor: actor, p_id: value.id,
    p_value: { sourceType: value.sourceType, name: value.name, providerAccountId: value.providerAccountId, externalRef: value.externalRef, active: value.active },
    p_expected_version: value.expectedVersion,
  }));
}

// ---- Access management (Super Admin; checked again in the database) ----
export async function listAccountingAccess(actor: string): Promise<AccessRow[]> {
  const db = await service();
  const { data, error } = await db.rpc("accounting_access_list", { p_actor: actor });
  if (error || !data || typeof data !== "object") throw new Error("unavailable");
  const answer = data as Record<string, unknown>;
  if (answer["ok"] !== true) throw new Error(answer["error"] === "forbidden" ? "forbidden" : "unavailable");
  const rows = Array.isArray(answer["rows"]) ? (answer["rows"] as Record<string, unknown>[]) : [];
  return rows.map((row) => ({
    userId: String(row["userId"]), email: text(row["email"]), permissions: permissionsOf(row["permissions"]),
    active: row["active"] === true, note: text(row["note"]), version: whole(row["version"]),
    updatedAt: text(row["updatedAt"]), superAdmin: row["superAdmin"] === true,
  }));
}
export async function findAccountingUser(actor: string, email: string): Promise<FoundUser> {
  const db = await service();
  const { data, error } = await db.rpc("accounting_find_user", { p_actor: actor, p_email: email });
  if (error || !data || typeof data !== "object") return { ok: false, code: "failed" };
  const row = data as Record<string, unknown>;
  if (row["ok"] !== true) return { ok: false, code: text(row["error"]) ?? "failed" };
  return { ok: true, userId: String(row["userId"]), email: text(row["email"]), superAdmin: row["superAdmin"] === true, listed: row["listed"] === true };
}
export async function setAccountingAccess(actor: string, value: {
  userId: string; permissions: AccountingPermission[]; active: boolean; note: string | null; expectedVersion: number;
}): Promise<AccountingSave> {
  const db = await service();
  return saved(await db.rpc("accounting_access_set", {
    p_actor: actor, p_user: value.userId, p_permissions: value.permissions, p_active: value.active,
    p_note: value.note, p_expected_version: value.expectedVersion,
  }));
}
