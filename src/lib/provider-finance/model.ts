// Provider Finance Management (order 33, stage 1): browser-safe types, permitted values and the
// reading of recorded financial information. Nothing here contacts a provider or changes a balance.
import { z } from "zod";

/** Individual permissions a Super Admin grants to an Admin. The Super Admin holds both without registration. */
export const FINANCE_VIEW_PERMISSION = "view_provider_finance";
export const FINANCE_MANAGE_PERMISSION = "manage_provider_finance";
export const FINANCE_PERMISSIONS = [FINANCE_VIEW_PERMISSION, FINANCE_MANAGE_PERMISSION] as const;
export type FinancePermission = (typeof FINANCE_PERMISSIONS)[number];

export type FinanceRights = { view: boolean; manage: boolean; superAdmin: boolean };
export const NO_FINANCE_RIGHTS: FinanceRights = { view: false, manage: false, superAdmin: false };
export type FinanceResult<T> = { ok: true; data: T } | { ok: false; code: "forbidden" | "unavailable" };
export type FinanceSaveResult = { ok: true; id: string; version: number } | { ok: false; code: "forbidden" | "invalid" | "conflict" | "duplicate" | "not_found" | "failed" };
export type FinanceGrantRow = { userId: string; email: string | null; view: boolean; manage: boolean };

export const BILLING_METHODS = ["prepaid", "subscription", "usage", "quota"] as const;
export type BillingMethod = (typeof BILLING_METHODS)[number];
export const DATA_SOURCES = ["api", "manual", "calculated"] as const;
export type DataSource = (typeof DATA_SOURCES)[number];
export const READING_KINDS = ["reported", "manual", "calculated", "subscription", "quota"] as const;
export type ReadingKind = (typeof READING_KINDS)[number];

/** Default thresholds of a new account: warning at 50 % remaining, urgent at 25 %; exhausted funds are critical. */
export const DEFAULT_WARNING_PERCENT = 50;
export const DEFAULT_URGENT_PERCENT = 25;
export const REFRESH_CHOICES = [15, 60, 360, 1440, 10080] as const;
export const REFRESH_BOUNDS = { min: 5, max: 10080 } as const;

export type FinanceReading = {
  kind: ReadingKind; amount: number | null; currency: string | null; unit: string | null;
  details: Record<string, string | number | null>; observedAt: string; source: string | null;
};
export type FinanceAccount = {
  id: string; providerKey: string; providerName: string; serviceName: string; dashboardUrl: string | null; accountRef: string | null;
  currency: string; billingUnit: string; billingMethod: BillingMethod; dataSource: DataSource; adapterKey: string | null;
  referenceAmount: number | null; warningPercent: number; urgentPercent: number; refreshMinutes: number; monitoring: boolean;
  version: number; updatedAt: string; readings: FinanceReading[];
};
export type AdapterInfo = { key: string; label: string; balance: boolean; expenses: boolean; plan: boolean };
export type FinanceData = { accounts: FinanceAccount[]; knownProviders: string[]; adapters: AdapterInfo[]; now: string };

// ---- What an administrator may save ----
const name = z.string().trim().min(1).max(80);
export const identitySchema = z.object({
  providerName: name,
  serviceName: name,
  dashboardUrl: z.string().trim().regex(/^https:\/\/\S{1,300}$/).nullable(),
  accountRef: z.string().trim().min(1).max(120).nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  billingUnit: z.string().trim().min(1).max(40),
  billingMethod: z.enum(BILLING_METHODS),
  dataSource: z.enum(DATA_SOURCES),
});
export type AccountIdentity = z.infer<typeof identitySchema>;
export const settingsSchema = z.object({
  // Any positive amount; null = no reference amount. It is a setting, never a top-up or a balance.
  referenceAmount: z.number().positive().finite().nullable(),
  warningPercent: z.number().gt(0).lt(100),
  urgentPercent: z.number().gt(0).lt(100),
  refreshMinutes: z.number().int().min(REFRESH_BOUNDS.min).max(REFRESH_BOUNDS.max),
  monitoring: z.boolean(),
}).refine((s) => s.urgentPercent < s.warningPercent);
export type AccountSettings = z.infer<typeof settingsSchema>;

/** The registry key of a provider, from its name: "Runware" -> "runware", "Lovable AI" -> "lovable-ai". */
export function providerKeyOf(providerName: string): string | null {
  const key = providerName.trim().toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return /^[a-z0-9][a-z0-9_-]{0,39}$/.test(key) ? key : null;
}

// ---- Reading the recorded information ----
/** The kind of reading an account's balance comes from, by its chosen data source. */
export const balanceKind = (source: DataSource): ReadingKind => (source === "api" ? "reported" : source);
export const readingOf = (account: FinanceAccount, kind: ReadingKind): FinanceReading | null =>
  account.readings.find((r) => r.kind === kind) ?? null;

/** A reading older than twice the account's refresh interval is shown as outdated. */
export function isOutdated(reading: FinanceReading, refreshMinutes: number, now: string): boolean {
  const age = Date.parse(now) - Date.parse(reading.observedAt);
  return !Number.isFinite(age) || age > refreshMinutes * 2 * 60_000;
}

export type AccountState = ReadingKind | "unknown" | "outdated";
export type AccountStanding = { state: AccountState; reading: FinanceReading | null };
/**
 * What is known about an account. Missing data is "unknown" with no reading: it is never a zero.
 * Subscription and quota accounts show their plan record; the others the balance of their data source.
 */
export function accountStanding(account: FinanceAccount, now: string): AccountStanding {
  const kind: ReadingKind = account.billingMethod === "subscription" ? "subscription" : account.billingMethod === "quota" ? "quota" : balanceKind(account.dataSource);
  const reading = readingOf(account, kind);
  if (!reading) return { state: "unknown", reading: null };
  if (kind !== "subscription" && kind !== "quota" && (reading.amount === null || reading.currency !== account.currency)) return { state: "unknown", reading: null };
  return { state: isOutdated(reading, account.refreshMinutes, now) ? "outdated" : kind, reading };
}

/** Share of the reference amount still available, in percent; null when either value is missing. */
export function remainingPercent(referenceAmount: number | null, amount: number | null): number | null {
  if (referenceAmount === null || amount === null || !(referenceAmount > 0)) return null;
  return Math.round((amount / referenceAmount) * 1000) / 10;
}

export const financeHead = (title: string) => ({ meta: [
  { title: `${title} — Project Joy Admin` },
  { name: "description", content: `Provider finance administration: ${title}. Staff only.` },
  { property: "og:title", content: `${title} — Project Joy Admin` },
  { property: "og:description", content: `Provider finance administration: ${title}. Staff only.` },
  { property: "og:type", content: "website" },
  { name: "twitter:card", content: "summary" },
  { name: "robots", content: "noindex, nofollow" },
] });
