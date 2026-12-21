// Project Joy Accounting, stage 1 (Order 35): the shared, browser-safe model. Permissions, the six
// subsections, record kinds and source types live here once; the database holds the same lists in
// `accounting_perms()` and `accounting_nature_class()` and has the last word on every request.
import { z } from "zod";

// ---- Permissions ----
export const ACCOUNTING_PERMISSIONS = [
  "view_overview", "view_income", "view_income_details", "view_expenses", "view_expense_details", "edit_records", "correct_records",
  "confirm_reconciliations", "view_charity", "view_charity_details", "view_documents", "download_documents", "upload_documents", "link_documents", "correct_documents", "export_reports", "view_control", "manage_control", "use_ai_assistant", "manage_settings",
] as const;
export type AccountingPermission = (typeof ACCOUNTING_PERMISSIONS)[number];
export const isAccountingPermission = (value: unknown): value is AccountingPermission =>
  typeof value === "string" && (ACCOUNTING_PERMISSIONS as readonly string[]).includes(value);

/** Permissions that open something today; the others are stored for subsections built later. */
export const WORKING_PERMISSIONS: readonly AccountingPermission[] = [
  "view_overview", "view_income", "view_income_details", "view_expenses", "view_expense_details", "edit_records", "correct_records",
  "confirm_reconciliations", "view_charity", "view_charity_details",
  "view_documents", "download_documents", "upload_documents", "link_documents", "correct_documents", "export_reports", "view_control", "manage_control", "manage_settings",
];
export const permissionWorks = (permission: AccountingPermission): boolean => WORKING_PERMISSIONS.includes(permission);

export interface AccountingRights { superAdmin: boolean; permissions: AccountingPermission[] }
export const NO_ACCOUNTING_RIGHTS: AccountingRights = { superAdmin: false, permissions: [] };

/** The Super Admin holds everything, whatever the list says; anyone else only what is listed. */
export const hasAccounting = (rights: AccountingRights, permission: AccountingPermission): boolean =>
  rights.superAdmin || rights.permissions.includes(permission);
/** May open the section at all. */
export const inAccounting = (rights: AccountingRights): boolean => rights.superAdmin || rights.permissions.length > 0;

// ---- The six subsections ----
// `available` says whether the subsection is built. A stored permission never opens one that is not.
export const ACCOUNTING_SECTIONS = [
  { key: "overview", permission: "view_overview", available: true },
  { key: "income", permission: "view_income", available: true },
  { key: "expenses", permission: "view_expenses", available: true },
  { key: "charity", permission: "view_charity", available: true },
  { key: "documents", permission: "view_documents", available: true },
  { key: "control", permission: "view_control", available: true },
  { key: "settings", permission: "manage_settings", available: true },
] as const satisfies readonly { key: string; permission: AccountingPermission; available: boolean }[];
export type AccountingSectionKey = (typeof ACCOUNTING_SECTIONS)[number]["key"];
export type SectionState = "open" | "no_access" | "unavailable";
export const sectionState = (rights: AccountingRights, key: AccountingSectionKey): SectionState => {
  const section = ACCOUNTING_SECTIONS.find((s) => s.key === key);
  if (!section || !section.available) return "unavailable";
  return hasAccounting(rights, section.permission) ? "open" : "no_access";
};

// ---- Financial records ----
export const RECORD_NATURES = [
  "monetary_income", "monetary_payment", "customer_refund", "provider_topup", "provider_reported_expense",
  "document_confirmed_expense", "estimated_cost", "internal_credits", "charity_credit_equivalent", "charity_bank_transfer",
  "payment_fee", "payment_settlement",
] as const;
export type RecordNature = (typeof RECORD_NATURES)[number];
export type NatureClass = "money_in" | "money_out" | "cost" | "internal";
/**
 * Money that really moved, an operating cost calculation, or not money at all. A provider top-up is
 * money_out and the later use of the same funds is cost: the two are never added as two expenses, and
 * internal credits are never income. A payment processing fee is money that left (recorded once); a payment
 * processor's payout only moves money already recorded as income, so it is internal.
 */
export const NATURE_CLASS: Record<RecordNature, NatureClass> = {
  monetary_income: "money_in",
  monetary_payment: "money_out", customer_refund: "money_out", provider_topup: "money_out", charity_bank_transfer: "money_out",
  payment_fee: "money_out", payment_settlement: "internal",
  provider_reported_expense: "cost", document_confirmed_expense: "cost", estimated_cost: "cost",
  internal_credits: "internal", charity_credit_equivalent: "internal",
};
export const RECORD_ORIGINS = ["manual", "imported", "provider_reported", "document", "calculated"] as const;
export const RECORD_CONFIRMATIONS = ["confirmed", "unconfirmed", "estimated", "unknown"] as const;

/**
 * What a future import or form passes to the database function `accounting_record_add` — the single
 * entry for financial records. Amounts and rates travel as decimal text, never as JavaScript numbers;
 * a missing amount is null (unknown), never "0". `importKey` is the record's stable key in its source:
 * the same source and key always give the same record.
 */
export interface AccountingRecordInput {
  nature: RecordNature;
  categoryId: string | null;
  sourceId: string | null;
  sourceRef: string | null;
  importKey: string | null;
  amount: string | null;
  currency: string | null;
  credits: string | null;
  occurredAt: string;
  origin: (typeof RECORD_ORIGINS)[number];
  confirmation: (typeof RECORD_CONFIRMATIONS)[number];
  /** All four together with reportingAmount, or none: a conversion without its documented rate does not exist. */
  reportingAmount: string | null;
  reportingCurrency: string | null;
  exchangeRate: string | null;
  exchangeRateDate: string | null;
  exchangeRateSource: string | null;
  correctsId: string | null;
  note: string | null;
}

// ---- Categories and sources ----
export const CATEGORY_KINDS = ["income", "expense", "financial"] as const;
export type CategoryKind = (typeof CATEGORY_KINDS)[number];
export interface AccountingCategory { id: string; kind: CategoryKind; name: string; active: boolean; version: number }

/** Known source types. The database accepts any key of this shape, so a new type needs no redesign. */
export const SOURCE_TYPES = [
  "ai_provider", "payment_system", "product", "advertising", "subscription", "hosting", "storage",
  "business_expense", "charity", "other",
] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];
export interface AccountingSource {
  id: string; sourceType: string; name: string; providerAccountId: string | null; externalRef: string | null;
  active: boolean; version: number;
}
export interface ProviderAccountChoice { id: string; label: string }
/** A department or business direction: an optional label on expense records, created by the owner, never deleted. */
export interface AccountingDepartment { id: string; name: string; active: boolean; version: number }

// ---- Settings ----
export const VAT_STATUSES = ["registered", "not_registered"] as const;
export interface AccountingTax {
  country: string | null; taxNumber: string | null; vatNumber: string | null;
  vatStatus: (typeof VAT_STATUSES)[number] | null; note: string | null;
}
export const EMPTY_TAX: AccountingTax = { country: null, taxNumber: null, vatNumber: null, vatStatus: null, note: null };
export interface AccountingSettings {
  reportingCurrency: string; timeZone: string; fiscalYearStartMonth: number | null; tax: AccountingTax;
  importsEnabled: boolean; version: number;
  /** The owner's optional size limit for accounting documents; null = none. */
  documentMaxMb: number | null;
  /** Antivirus scanning of accounting documents: off until the Super Administrator switches it on. */
  antivirusEnabled: boolean;
}

const optionalText = (max: number) => z.string().trim().max(max).nullable();
export const settingsSchema = z.object({
  reportingCurrency: z.string().regex(/^[A-Z]{3}$/),
  timeZone: z.string().min(1).max(64),
  fiscalYearStartMonth: z.number().int().min(1).max(12).nullable(),
  tax: z.object({
    country: z.string().regex(/^[A-Z]{2}$/).nullable(),
    taxNumber: optionalText(60), vatNumber: optionalText(60),
    vatStatus: z.enum(VAT_STATUSES).nullable(),
    note: optionalText(2000),
  }),
  expectedVersion: z.number().int().min(0).max(1_000_000),
});
export const categorySchema = z.object({
  id: z.string().uuid().nullable(),
  kind: z.enum(CATEGORY_KINDS),
  name: z.string().trim().min(1).max(80),
  active: z.boolean(),
  expectedVersion: z.number().int().min(0).max(1_000_000),
});
export const departmentSchema = z.object({
  id: z.string().uuid().nullable(),
  name: z.string().trim().min(1).max(80),
  active: z.boolean(),
  expectedVersion: z.number().int().min(0).max(1_000_000),
});
export const sourceSchema = z.object({
  id: z.string().uuid().nullable(),
  sourceType: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
  name: z.string().trim().min(1).max(80),
  providerAccountId: z.string().uuid().nullable(),
  externalRef: optionalText(200),
  active: z.boolean(),
  expectedVersion: z.number().int().min(0).max(1_000_000),
});
export const accessSchema = z.object({
  userId: z.string().uuid(),
  permissions: z.array(z.enum(ACCOUNTING_PERMISSIONS)).max(ACCOUNTING_PERMISSIONS.length),
  active: z.boolean(),
  note: z.string().trim().max(200).nullable(),
  expectedVersion: z.number().int().min(0).max(1_000_000),
});

// ---- Access ----
export interface AccessRow {
  userId: string; email: string | null; permissions: AccountingPermission[]; active: boolean; note: string | null;
  version: number; updatedAt: string | null; superAdmin: boolean;
}
export type FoundUser =
  | { ok: true; userId: string; email: string | null; superAdmin: boolean; listed: boolean }
  | { ok: false; code: string };

// ---- Answers ----
export type AccountingRead<T> = { ok: true; data: T } | { ok: false; code: "forbidden" | "unavailable" };
export type AccountingSave = { ok: true } | { ok: false; code: string };
export interface AccountingHome { rights: AccountingRights; reportingCurrency: string; timeZone: string }
export interface AccountingSettingsData {
  rights: AccountingRights; settings: AccountingSettings; categories: AccountingCategory[]; sources: AccountingSource[];
  providerAccounts: ProviderAccountChoice[]; departments: AccountingDepartment[];
}

export const SETTINGS_TABS = ["general", "categories", "departments", "sources", "tax", "retention", "processes", "access"] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];
export const isSettingsTab = (value: unknown): value is SettingsTab =>
  typeof value === "string" && (SETTINGS_TABS as readonly string[]).includes(value);

export const accountingHead = (title: string) => ({ meta: [
  { title: `${title} — Project Joy Admin` },
  { name: "description", content: `Project Joy Accounting: ${title}. Authorized staff only.` },
  { property: "og:title", content: `${title} — Project Joy Admin` },
  { property: "og:description", content: `Project Joy Accounting: ${title}. Authorized staff only.` },
  { property: "og:type", content: "website" },
  { name: "twitter:card", content: "summary" },
  { name: "robots", content: "noindex, nofollow" },
] });
