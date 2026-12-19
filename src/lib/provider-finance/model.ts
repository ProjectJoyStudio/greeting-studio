// Provider Finance Management (orders 33 and 33.1): browser-safe types, permitted values and the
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
  /** Price of one second of compute in the account's currency; null = not set. Prices future time-billed operations only. */
  ratePerSecond: number | null;
  /** Whether the website may ask this account's provider for financial data (manual refresh and schedule). */
  syncEnabled: boolean;
  /** True when the website's recorded operations of this provider are charged to this account. */
  receivesOperations: boolean;
  /** State of the provider connection; null when no request was ever claimed. */
  sync: SyncState | null;
  /** How the calculated balance was reached; null without a confirmed or provider-reported balance. */
  calculated: CalcInfo | null;
  /** What the website itself recorded as used with this provider (storage); never a provider figure. */
  usage: UsageRecord | null;
};
export type AdapterInfo = {
  key: string; label: string; providerKeys: string[];
  balance: boolean; expenses: boolean; plan: boolean; records: boolean;
};
export type FinanceData = {
  accounts: FinanceAccount[]; knownProviders: string[]; adapters: AdapterInfo[]; now: string;
  /** The global switch of external synchronization. Locked off until separately authorized. */
  syncEnabled: boolean;
};

// ---- Synchronization, calculated balances and the website's own usage records (order 33.1) ----
export const SYNC_STATUSES = ["never", "running", "ok", "failed"] as const;
export type SyncStatus = (typeof SYNC_STATUSES)[number];
export type SyncState = {
  status: SyncStatus; lastAttemptAt: string | null; lastSuccessAt: string | null; lastErrorAt: string | null;
  lastErrorCode: string | null; errorsTotal: number; nextRetryAt: string | null;
};
export type SyncOutcome = { ok: true } | { ok: false; code: "forbidden" | "disabled" | "busy" | "not_due" | "not_automatic" | "not_monitored" | "sync_off" | "not_found" | "no_adapter" | "failed" };
export type UsageRecord = { files: number; bytes: number | null };
/**
 * The parts of a calculated balance: the newest confirmed or provider-reported balance, plus the
 * top-ups and corrections recorded after it, minus the expenses after it. Entries dated at or
 * before that balance are already inside it and are not counted again.
 */
export type CalcInfo = {
  baseKind: "manual" | "reported"; baseAmount: number; baseAt: string;
  /** False when the website's operations are charged to another account of the provider, or to none. */
  linked: boolean;
  topups: number; topupsCount: number; topupsOther: number;
  adjustments: number; adjustmentsCount: number;
  summaries: number; summariesCount: number; summariesOther: number;
  operations: number; operationsCount: number; estimatedCount: number; unknownCount: number; otherCount: number;
  amount: number;
};
/** Why a calculated balance is not exact. An empty list means every part was known. */
export type CalcDoubt = "estimated" | "unknown" | "other_currency" | "not_linked";
export function calcDoubts(c: CalcInfo): CalcDoubt[] {
  const doubts: CalcDoubt[] = [];
  if (c.unknownCount > 0) doubts.push("unknown");
  if (c.estimatedCount > 0) doubts.push("estimated");
  if (c.otherCount > 0 || c.topupsOther > 0 || c.summariesOther > 0) doubts.push("other_currency");
  if (!c.linked) doubts.push("not_linked");
  return doubts;
}

// ---- Financial warnings (order 33.2) ----
export const WARNING_KINDS = ["balance", "quota", "unknown", "outdated", "incomplete_expenses", "sync_failed"] as const;
export type WarningKind = (typeof WARNING_KINDS)[number];
/** In rising order. "attention" is for missing, outdated or incomplete data; the others are funding levels. */
export const WARNING_LEVELS = ["attention", "warning", "urgent", "critical"] as const;
export type WarningLevel = (typeof WARNING_LEVELS)[number];
export const WARNING_EVENTS = ["opened", "escalated", "lowered", "resolved"] as const;
export type WarningEventKind = (typeof WARNING_EVENTS)[number];
/** Where the recorded value came from. A calculated value is never a confirmation of sufficient funds. */
export const WARNING_RELIABILITIES = ["reported", "manual", "calculated", "quota"] as const;
export type WarningReliability = (typeof WARNING_RELIABILITIES)[number];
export type WarningEvent = { event: WarningEventKind; level: WarningLevel; at: string };
export type FinanceWarning = {
  id: string; accountId: string; providerName: string; serviceName: string; kind: WarningKind; level: WarningLevel; firstLevel: WarningLevel;
  /** The recorded balance or remaining quota; null when none is recorded (never zero). */
  amount: number | null; currency: string | null; unit: string | null;
  /** The reference funding amount, or the quota's total. */
  reference: number | null; thresholdPercent: number | null; remainingPercent: number | null;
  reliability: WarningReliability | null; outdated: boolean; valueAt: string | null;
  errorCode: string | null; unknownCount: number | null;
  openedAt: string; updatedAt: string; resolvedAt: string | null; events: WarningEvent[];
};
export type FinanceWarnings = { open: FinanceWarning[]; resolved: FinanceWarning[]; now: string };
/** The header indicator: open low-balance or quota warnings, other open warnings, monitored accounts. */
export type FinanceBell = { funds: number; other: number; accounts: number };
export const syncSetSchema = z.object({ id: z.string().uuid(), enabled: z.boolean(), expectedVersion: z.number().int().min(0).max(1_000_000) });

// ---- Recorded entries ----
export type FinanceTopUp = {
  id: string; accountId: string; amount: number; currency: string; occurredAt: string; transactionRef: string;
  receiptRef: string | null; note: string | null; createdAt: string; cancelledAt: string | null; cancelReason: string | null;
};
export type FinanceAdjustment = { id: string; accountId: string; amount: number; currency: string; reason: string; effectiveAt: string; createdAt: string };
export type FinanceConfirmation = { amount: number; currency: string | null; observedAt: string; note: string | null };
export type FinanceLedger = { adjustments: FinanceAdjustment[]; confirmations: FinanceConfirmation[] };
export const TOPUP_PAGE = 50;
export type FinanceTopUpPage = { rows: FinanceTopUp[]; more: boolean };
export type FinanceEntryResult = { ok: true; id: string } | { ok: false; code: "forbidden" | "invalid" | "duplicate" | "not_found" | "failed" };

// ---- Expenses read from the website's existing cost records ----
export const EXPENSE_BASES = ["reported", "estimated", "unknown"] as const;
/** reported = the provider stated the cost; estimated = calculated when the operation happened, from the rate then in force; unknown = no cost was recorded. */
export type ExpenseBasis = (typeof EXPENSE_BASES)[number];
export type ExpenseRow = {
  accountId: string | null; providerKey: string; service: string; product: string; source: string; basis: ExpenseBasis;
  currency: string | null; unit: string | null;
  /** Inside a period that already has a provider total for the account: detail of that total, never added to it. */
  covered: boolean;
  operations: number; amount: number | null; quantity: number | null;
};
export type ExpenseSummary = {
  id: string; accountId: string; from: string; to: string; amount: number; currency: string; source: "provider" | "manual";
  reference: string | null; note: string | null; createdAt: string;
};
export type ExpenseReport = { rows: ExpenseRow[]; summaries: ExpenseSummary[]; from: string | null; to: string | null };
export const EXPENSE_PERIODS = ["7d", "30d", "90d", "month", "prev_month", "all"] as const;
export type ExpensePeriod = (typeof EXPENSE_PERIODS)[number];
/** The half-open window [from, to) of a period, in UTC; null = no bound. */
export function periodBounds(period: ExpensePeriod, now: string): { from: string | null; to: string | null } {
  const at = new Date(now);
  const day = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate());
  const iso = (ms: number) => new Date(ms).toISOString();
  if (period === "all") return { from: null, to: null };
  if (period === "month") return { from: iso(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1)), to: null };
  if (period === "prev_month") return { from: iso(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() - 1, 1)), to: iso(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1)) };
  const days = period === "7d" ? 7 : period === "30d" ? 30 : 90;
  return { from: iso(day - (days - 1) * 86_400_000), to: null };
}

export const EXPENSE_GROUPINGS = ["provider", "service", "product"] as const;
export type ExpenseGrouping = (typeof EXPENSE_GROUPINGS)[number];
export type ExpenseMoney = { currency: string | null; reported: number | null; estimated: number | null };
export type ExpenseGroup = {
  key: string; operations: number; unknown: number; covered: number;
  /** One entry per currency. Amounts of different currencies are never added together. */
  money: ExpenseMoney[];
  quantities: Array<{ unit: string; quantity: number }>;
};
/** The group a row belongs to; a service is named together with its provider. */
export const expenseKey = (row: Pick<ExpenseRow, "providerKey" | "service" | "product">, by: ExpenseGrouping): string =>
  by === "provider" ? row.providerKey : by === "service" ? `${row.providerKey} · ${row.service}` : row.product;
/**
 * Groups expense rows for display. Reported and estimated amounts stay in separate columns, an
 * unknown cost is counted and never becomes 0, and operations already inside a provider total
 * ("covered") are only counted, so that nothing is added twice.
 */
export function groupExpenses(rows: readonly ExpenseRow[], by: ExpenseGrouping): ExpenseGroup[] {
  const groups = new Map<string, ExpenseGroup>();
  for (const row of rows) {
    const key = expenseKey(row, by);
    let group = groups.get(key);
    if (!group) { group = { key, operations: 0, unknown: 0, covered: 0, money: [], quantities: [] }; groups.set(key, group); }
    group.operations += row.operations;
    if (row.quantity !== null && row.unit) {
      const q = group.quantities.find((x) => x.unit === row.unit);
      if (q) q.quantity += row.quantity; else group.quantities.push({ unit: row.unit, quantity: row.quantity });
    }
    if (row.covered) { group.covered += row.operations; continue; }
    if (row.basis === "unknown" || row.amount === null) { group.unknown += row.operations; continue; }
    let money = group.money.find((m) => m.currency === row.currency);
    if (!money) { money = { currency: row.currency, reported: null, estimated: null }; group.money.push(money); }
    if (row.basis === "reported") money.reported = (money.reported ?? 0) + row.amount;
    else money.estimated = (money.estimated ?? 0) + row.amount;
  }
  return [...groups.values()].sort((a, b) => a.key.localeCompare(b.key));
}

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
  // Optional price per second of compute; null = not set. A setting only: it never changes a recorded expense.
  ratePerSecond: z.number().positive().max(1000).nullable().optional(),
}).refine((s) => s.urgentPercent < s.warningPercent);
export type AccountSettings = z.infer<typeof settingsSchema>;

// Entries of order 33.1. Each is checked again in the database function that records it.
const id = z.string().uuid();
const when = z.string().datetime({ offset: true });
const code3 = z.string().regex(/^[A-Z]{3}$/);
const optional = (max: number) => z.string().trim().min(1).max(max).nullable();
const LIMIT = 1_000_000_000_000;
/** A balance read from the provider's dashboard. It may be negative (a debt); it is never assumed. */
export const balanceSchema = z.object({ accountId: id, amount: z.number().finite().min(-LIMIT).max(LIMIT), observedAt: when, note: optional(500) });
/** A completed external top-up. Recording it starts no payment and changes no customer credit. */
export const topUpSchema = z.object({
  accountId: id, amount: z.number().positive().finite().max(LIMIT), currency: code3, occurredAt: when,
  transactionRef: z.string().trim().min(1).max(120), receiptRef: optional(200), note: optional(500),
});
export const adjustmentSchema = z.object({
  accountId: id, amount: z.number().finite().min(-LIMIT).max(LIMIT).refine((n) => n !== 0),
  reason: z.string().trim().min(3).max(500), effectiveAt: when,
});
/** A provider-billed expense total for a period (an invoice or a statement), entered by hand. */
export const summarySchema = z.object({
  accountId: id, from: when, to: when, amount: z.number().finite().min(0).max(LIMIT), currency: code3,
  reference: optional(200), note: optional(500),
}).refine((s) => Date.parse(s.to) > Date.parse(s.from));
export const cancelSchema = z.object({ kind: z.enum(["topup", "summary"]), id, reason: z.string().trim().min(3).max(500) });
export const connectionSchema = z.object({
  id, adapterKey: z.string().regex(/^[a-z0-9_-]{1,60}$/).nullable(), receivesOperations: z.boolean(),
  expectedVersion: z.number().int().min(0).max(1_000_000),
});
export const entrySchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("balance"), value: balanceSchema }),
  z.object({ type: z.literal("topup"), value: topUpSchema }),
  z.object({ type: z.literal("adjustment"), value: adjustmentSchema }),
  z.object({ type: z.literal("summary"), value: summarySchema }),
  z.object({ type: z.literal("cancel"), value: cancelSchema }),
]);
export type FinanceEntry = z.infer<typeof entrySchema>;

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
