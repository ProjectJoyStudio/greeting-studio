// JOY Charity administration (Order 34.1): shapes and pure rules shared by the pages and the server.
// Money is always decimal text exactly as recorded; it is never recalculated from the current rate.

import type { Lang } from "@/lib/i18n/types";

import { texts, type CharityTexts, type DonationStatus } from "./model";

export type AdminRead<T> = { ok: true; data: T } | { ok: false; code: "forbidden" | "unavailable" };
export type AdminWrite<T = Record<never, never>> = ({ ok: true } & T) | { ok: false; code: string; remaining?: number };

// ---- Periods ----

export const CHARITY_RANGES = ["today", "week", "month", "year", "custom", "all"] as const;
export type CharityRange = (typeof CHARITY_RANGES)[number];

/**
 * The start (inclusive) and end (exclusive) of a period in the administrator's own time zone.
 * "All time" and an empty custom side have no bound. Weeks start on Monday.
 */
export function rangeBounds(range: CharityRange, from: string, to: string, now: Date = new Date()): { from: string | null; to: string | null } {
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const today = day(now);
  if (range === "all") return { from: null, to: null };
  if (range === "today") return { from: today.toISOString(), to: null };
  if (range === "week") {
    const start = new Date(today);
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    return { from: start.toISOString(), to: null };
  }
  if (range === "month") return { from: new Date(today.getFullYear(), today.getMonth(), 1).toISOString(), to: null };
  if (range === "year") return { from: new Date(today.getFullYear(), 0, 1).toISOString(), to: null };
  const local = (value: string, addDays: number): string | null => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!m) return null;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + addDays);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  };
  return { from: local(from, 0), to: local(to, 1) };
}

// ---- General statistics ----

export interface CharityStats {
  settings: { enabled: boolean; owner_authorized: boolean; rate_eur: string | null; collection_target: number | null };
  current: { id: string; number: number; target_credits: number | null; collected_credits: number; opened_at: string } | null;
  lifetime: {
    current_credits: number;
    awaiting_credits: number;
    transferred_credits: number;
    completed_collections: number;
    total_credits: number;
    total_donations: number;
    total_donors: number;
    total_amount_eur: string;
  };
  period: {
    donations: number;
    donors: number;
    credits: number;
    from_purchased: number;
    from_bonus: number;
    amount_eur: string;
    purchased_eur: string;
    bonus_eur: string;
  };
  test: { donations: number; credits: number; amount_eur: string };
}

/** Current + awaiting transfer + transferred must equal every real donated credit, counted once. */
export const creditsReconcile = (l: CharityStats["lifetime"]): boolean =>
  l.current_credits + l.awaiting_credits + l.transferred_credits === l.total_credits;

// ---- Donation history ----

export type DonationScope = "real" | "test" | "all";
export interface DonationFilters {
  q: string;
  from: string | null;
  to: string | null;
  /** "" = every collection, "none" = not in a collection, otherwise a collection id. */
  collection: string;
  status: "" | DonationStatus;
  scope: DonationScope;
}

export interface AdminDonation {
  id: string;
  user_id: string;
  credits: number;
  from_purchased: number;
  from_bonus: number;
  origin: { bonus_balance_origin?: string | null } | null;
  rate_eur: string;
  amount_eur: string;
  status: DonationStatus;
  is_test: boolean;
  purchased_txn_id: string | null;
  bonus_txn_id: string | null;
  created_at: string;
  collection_id: string | null;
  collection_number: number | null;
}

export interface DonationPage {
  total: number;
  /** Credits and EUR equivalent of the successful donations that match the filters. */
  credits: number;
  amount_eur: string;
  items: AdminDonation[];
}

export const DONATION_PAGE_SIZE = 25;
/** The most rows one export holds; a larger selection must be narrowed by period. */
export const EXPORT_MAX_ROWS = 20_000;

const csvCell = (value: string | number | null): string => {
  const text = value === null ? "" : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** The accounting export: one line per donation, values exactly as recorded. */
export function donationsCsv(rows: AdminDonation[]): string {
  const head = [
    "donation_id", "user_id", "created_at_utc", "credits", "from_purchased_balance", "from_bonus_balance", "bonus_balance_origin",
    "rate_eur_per_credit", "equivalent_eur", "status", "test_account", "collection_number", "wallet_txn_purchased", "wallet_txn_bonus",
  ];
  const lines = rows.map((d) => [
    d.id, d.user_id, d.created_at, d.credits, d.from_purchased, d.from_bonus, d.origin?.bonus_balance_origin ?? "",
    d.rate_eur, d.amount_eur, d.status, d.is_test ? "yes" : "no", d.collection_number, d.purchased_txn_id, d.bonus_txn_id,
  ].map(csvCell).join(","));
  // The byte-order mark lets spreadsheet programs read the file as UTF-8.
  return `\uFEFF${[head.join(","), ...lines].join("\r\n")}\r\n`;
}

// ---- Collections ----

export type CollectionStatus = "active" | "awaiting_transfer" | "partially_transferred" | "transferred";
export type ReportStatus = "draft" | "published" | "unpublished" | "archived";

export interface ReportRef {
  id: string;
  status: ReportStatus;
  titles: CharityTexts | null;
  foundation: string | null;
  transfer_date?: string | null;
}

export interface TransferConfirmation {
  id: string;
  credits: number;
  report_id: string;
  note: string | null;
  confirmed_at: string;
  confirmed_by: string;
  /** The separate record that reversed this confirmation; the confirmation itself is never changed. */
  correction: { id: string; reason: string; corrected_at: string; corrected_by: string } | null;
  /** The linked report was last published before the correction and may still describe the mistaken amount. */
  report_review: boolean;
}

export interface CurrentCollection {
  id: string;
  number: number;
  opened_at: string;
  target_credits: number | null;
  collected_credits: number;
  donations: number;
  amount_eur: string;
}

export interface CompletedCollection {
  id: string;
  number: number;
  status: Exclude<CollectionStatus, "active">;
  opened_at: string;
  closed_at: string;
  close_kind: "target_reached" | "early" | null;
  close_reason: string | null;
  target_credits: number | null;
  collected_credits: number;
  transferred_credits: number;
  donations: number;
  amount_eur: string;
  reports: ReportRef[];
  confirmations: TransferConfirmation[];
}

export interface CollectionsData {
  next_target: number | null;
  current: CurrentCollection | null;
  total: number;
  completed: CompletedCollection[];
  report_options: ReportRef[];
}

export const COLLECTION_PAGE_SIZE = 20;

/**
 * Reads the credits an administrator confirms as covered by an external transfer.
 * Only whole credits, at least 1 and never more than what is still unconfirmed in that collection.
 */
export function parseConfirmedCredits(raw: string, remaining: number): { ok: true; credits: number } | { ok: false; error: "empty" | "not_whole" | "over_remaining" } {
  const value = raw.trim();
  if (!value) return { ok: false, error: "empty" };
  if (!/^\d{1,10}$/.test(value) || Number(value) < 1) return { ok: false, error: "not_whole" };
  if (Number(value) > remaining) return { ok: false, error: "over_remaining" };
  return { ok: true, credits: Number(value) };
}

/** Credits that count as transferred: every confirmation that was not corrected. */
export const effectiveConfirmed = (confirmations: Array<Pick<TransferConfirmation, "credits" | "correction">>): number =>
  confirmations.reduce((sum, c) => sum + (c.correction ? 0 : c.credits), 0);

/** The transfer status a completed collection has for its confirmed credits; the database enforces the same rule. */
export function transferStatusOf(collected: number, transferred: number): Exclude<CollectionStatus, "active"> {
  if (transferred >= collected) return "transferred";
  return transferred > 0 ? "partially_transferred" : "awaiting_transfer";
}

// ---- Pages ----

export const REPORT_PAGE_SIZE = 20;
export const PUBLIC_REPORT_PAGE_SIZE = 10;
export const pageCount = (total: number, pageSize: number): number => Math.max(1, Math.ceil(total / pageSize));

// ---- Unused pictures ----

export interface UnusedFile {
  id: string;
  kind: "illustration" | "report_photo";
  created_at: string;
  removal_state: "deleting" | "partial" | null;
  /** Old enough to be deleted (or a deletion that must be finished). */
  eligible: boolean;
  busy: boolean;
  /** A short-lived address of the picture, while the file is intact. */
  url: string | null;
}
export interface UnusedFiles { total: number; grace_hours: number; items: UnusedFile[] }

// ---- Public reports ----

export interface ReportPhoto { bucket: string; path: string }

export interface ReportContent {
  titles: CharityTexts;
  foundation: string;
  /** ISO 3166 two-letter code; its name is shown in the reader's language. */
  country: string;
  /** The real transfer date, YYYY-MM-DD. */
  transfer_date: string;
  /** The real transferred amount as decimal text, in its original currency. Never converted. */
  amount: string;
  currency: string;
  /** What the transfer is meant for. */
  purposes: CharityTexts;
  /** Only what the foundation has confirmed as done; empty until then. */
  results: CharityTexts;
  website: string;
  photos: ReportPhoto[];
}

export const EMPTY_REPORT: ReportContent = {
  titles: {}, foundation: "", country: "", transfer_date: "", amount: "", currency: "", purposes: {}, results: {}, website: "", photos: [],
};
export const REPORT_PHOTOS_MAX = 8;
export const REPORT_PHOTO_MAX_BYTES = 4 * 1024 * 1024;
export const ILLUSTRATION_MAX_BYTES = 2 * 1024 * 1024;

const str = (value: unknown): string => (typeof value === "string" ? value : "");

export function reportContentOf(value: unknown): ReportContent {
  const v = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const photos: ReportPhoto[] = [];
  for (const p of Array.isArray(v["photos"]) ? v["photos"] : []) {
    const r = p && typeof p === "object" ? (p as Record<string, unknown>) : {};
    if (typeof r["bucket"] === "string" && typeof r["path"] === "string") photos.push({ bucket: r["bucket"], path: r["path"] });
  }
  return {
    titles: texts(v["titles"]), foundation: str(v["foundation"]), country: str(v["country"]), transfer_date: str(v["transfer_date"]),
    amount: str(v["amount"]), currency: str(v["currency"]), purposes: texts(v["purposes"]), results: texts(v["results"]),
    website: str(v["website"]), photos,
  };
}

export type ReportField = "title" | "foundation" | "country" | "transfer_date" | "amount" | "currency" | "purpose";

/** What a report still lacks before it may be published; the database checks the same list. */
export function missingForPublication(c: ReportContent): ReportField[] {
  const any = (t: CharityTexts) => Object.values(t).some((v) => Boolean(v && v.trim()));
  const missing: ReportField[] = [];
  if (!any(c.titles)) missing.push("title");
  if (!c.foundation.trim()) missing.push("foundation");
  if (!/^[A-Z]{2}$/.test(c.country)) missing.push("country");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(c.transfer_date)) missing.push("transfer_date");
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(c.amount) || Number(c.amount) <= 0) missing.push("amount");
  if (!/^[A-Z]{3}$/.test(c.currency)) missing.push("currency");
  if (!any(c.purposes)) missing.push("purpose");
  return missing;
}

export interface AdminReport {
  id: string;
  status: ReportStatus;
  content: ReportContent;
  version: number;
  has_published: boolean;
  /** The saved text differs from what visitors read. */
  changed: boolean;
  ready: boolean;
  first_published_at: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  collections: Array<{ id: string; number: number; confirmed_credits: number }>;
}

export interface CollectionOption { id: string; number: number; status: CollectionStatus; collected_credits: number; closed_at: string | null }

export interface ReportsData {
  /** Every report in any status; `reports` holds one page of them. */
  total: number;
  reports: AdminReport[];
  collection_options: CollectionOption[];
  /** Short-lived addresses of the stored photographs, by storage path. */
  photo_urls: Record<string, string>;
}

export interface PublicReport {
  id: string;
  content: ReportContent;
  collections: number[];
  first_published_at: string | null;
  published_at: string | null;
  photo_urls: string[];
}

export interface PublicReports {
  /** Lifetime credits donated — credits only, never a money equivalent. */
  total_credits: number;
  completed_collections: number;
  infos: CharityTexts;
  /** Published reports in total; `reports` holds one page of them. */
  total: number;
  page: number;
  reports: PublicReport[];
}

/** A country's name in the reader's language; the code itself when the browser cannot name it. */
export function countryName(code: string, lang: Lang): string {
  if (!/^[A-Z]{2}$/.test(code)) return code;
  try {
    return new Intl.DisplayNames([lang], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** An amount in its original currency, exactly as recorded: digits are grouped, never rounded or converted. */
export function originalAmount(amount: string, currency: string, lang: Lang): string {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(amount);
  if (!m) return [amount, currency].filter(Boolean).join(" ");
  let whole = m[1] ?? "0";
  try {
    whole = new Intl.NumberFormat(lang, { maximumFractionDigits: 0 }).format(BigInt(whole));
  } catch { /* the plain digits are shown */ }
  let separator = ".";
  try {
    separator = new Intl.NumberFormat(lang).formatToParts(1.5).find((p) => p.type === "decimal")?.value ?? ".";
  } catch { /* a point is shown */ }
  return `${whole}${m[2] ? `${separator}${m[2].padEnd(2, "0")}` : ""} ${currency}`.trim();
}

// ---- Filters kept in the page address ----

export type CharitySearch = {
  range?: string; from?: string; to?: string; q?: string; collection?: string; status?: string; scope?: string; page?: number;
};
export type CharityPatch = { [K in keyof CharitySearch]?: CharitySearch[K] | undefined };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function readCharitySearch(search: Record<string, unknown>): CharitySearch {
  const out: CharitySearch = {};
  const text = (key: string, test: (value: string) => boolean): string | undefined => {
    const value = search[key];
    return typeof value === "string" && test(value) ? value : undefined;
  };
  const range = text("range", (v) => (CHARITY_RANGES as readonly string[]).includes(v)); if (range) out.range = range;
  const from = text("from", (v) => DATE.test(v)); if (from) out.from = from;
  const to = text("to", (v) => DATE.test(v)); if (to) out.to = to;
  const q = text("q", (v) => v.length > 0 && v.length <= 80); if (q) out.q = q;
  const collection = text("collection", (v) => v === "none" || UUID.test(v)); if (collection) out.collection = collection;
  const status = text("status", (v) => v === "completed" || v === "reversed"); if (status) out.status = status;
  const scope = text("scope", (v) => v === "test" || v === "all"); if (scope) out.scope = scope;
  const page = Number(search["page"]);
  if (Number.isInteger(page) && page > 1 && page <= 100_000) out.page = page;
  return out;
}

export function mergeCharitySearch(prev: CharitySearch, patch: CharityPatch): CharitySearch {
  const merged: Record<string, unknown> = { ...prev };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || value === "") delete merged[key]; else merged[key] = value;
  }
  return readCharitySearch(merged);
}

export const rangeOf = (search: CharitySearch): CharityRange =>
  (CHARITY_RANGES as readonly string[]).includes(search.range ?? "") ? (search.range as CharityRange) : "all";

export const charityAdminHead = (title: string) => ({ meta: [
  { title: `${title} — Project Joy Admin` },
  { name: "description", content: `JOY Charity Donation Box administration: ${title}. Staff only.` },
  { property: "og:title", content: `${title} — Project Joy Admin` },
  { property: "og:description", content: `JOY Charity Donation Box administration: ${title}. Staff only.` },
  { property: "og:type", content: "website" },
  { name: "twitter:card", content: "summary" },
  { name: "robots", content: "noindex, nofollow" },
] });
