// JOY charity donation box: shapes shared by the website and the server. No money values reach customers.

import type { Lang } from "@/lib/i18n/types";

const LANG_CODES: readonly Lang[] = ["en", "ru", "uk", "pl", "de", "fr"];

export type CharityTexts = Partial<Record<Lang, string>>;

/** What every visitor may see: the total of donated credits and the box texts. */
export interface CharityPublicState {
  totalCredits: number;
  /** True only when the administrator switched donations on, set the value of a credit and the owner authorized them. */
  open: boolean;
  titles: CharityTexts;
  descriptions: CharityTexts;
  /** Set once an administrator has replaced the built-in illustration (Order 34.1). */
  illustrationVersion: number | null;
  /** A page of this website with the public reports; null until that page exists. */
  reportsPath: string | null;
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

function texts(value: unknown): CharityTexts {
  const source = record(value);
  const out: CharityTexts = {};
  for (const code of LANG_CODES) {
    const text = source[code];
    if (typeof text === "string" && text.trim()) out[code] = text.trim();
  }
  return out;
}

const wholeNumber = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;

export function parsePublicState(value: unknown): CharityPublicState {
  const source = record(value);
  const version = source["illustration_version"];
  const path = source["reports_path"];
  return {
    totalCredits: wholeNumber(source["total_credits"]),
    open: source["open"] === true,
    titles: texts(source["titles"]),
    descriptions: texts(source["descriptions"]),
    illustrationVersion: typeof version === "number" ? version : null,
    reportsPath: typeof path === "string" && /^\/(?!\/)[A-Za-z0-9/_-]*$/.test(path) ? path : null,
  };
}

export type DonationInputError = "empty" | "not_whole" | "too_small" | "over_balance";

/**
 * Reads the number of credits a customer typed. Credits are whole units, as everywhere in the wallet.
 * The server checks the amount and the balance again; this only guides the form.
 */
export function parseDonationAmount(
  raw: string,
  available: number,
): { ok: true; credits: number } | { ok: false; error: DonationInputError } {
  const text = raw.trim();
  if (!text) return { ok: false, error: "empty" };
  if (!/^\d{1,9}$/.test(text)) return { ok: false, error: "not_whole" };
  const credits = Number(text);
  if (credits < 1) return { ok: false, error: "too_small" };
  if (credits > available) return { ok: false, error: "over_balance" };
  return { ok: true, credits };
}

export type DonateError = "invalid_request" | "unavailable" | "insufficient_credits" | "failed";

export type DonateResult =
  | { ok: true; credits: number; balance: number; reused: boolean }
  | { ok: false; code: DonateError; balance?: number };

export type DonationStatus = "completed" | "reversed";

export interface MyDonation {
  id: string;
  credits: number;
  status: DonationStatus;
  createdAt: string;
}

export interface MyDonations {
  /** Credits of this customer's successful donations. */
  total: number;
  count: number;
  items: MyDonation[];
}

export function parseMyDonations(value: unknown): MyDonations {
  const source = record(value);
  const rows = Array.isArray(source["items"]) ? source["items"] : [];
  const items: MyDonation[] = [];
  for (const row of rows) {
    const r = record(row);
    const id = r["id"];
    const createdAt = r["created_at"];
    if (typeof id !== "string" || typeof createdAt !== "string") continue;
    items.push({ id, credits: wholeNumber(r["credits"]), status: r["status"] === "reversed" ? "reversed" : "completed", createdAt });
  }
  return { total: wholeNumber(source["total"]), count: wholeNumber(source["count"]), items };
}

// ---- Prepared for the administrative section (Order 34.1) ----

export interface CharityAdminSettings {
  enabled: boolean;
  ownerAuthorized: boolean;
  /** Exact decimal as text, e.g. "0.050000"; null while no value is set. */
  rateEur: string | null;
  titles: CharityTexts;
  descriptions: CharityTexts;
  hasIllustration: boolean;
  reportsPath: string | null;
  version: number;
}

export interface CharityAdminStats {
  donations: number;
  donors: number;
  credits: number;
  fromPurchased: number;
  fromBonus: number;
  /** Exact decimal as text. */
  amountEur: string;
  reversed: number;
  testDonations: number;
  testCredits: number;
}

export interface CharityAdminDonation {
  id: string;
  userId: string;
  credits: number;
  fromPurchased: number;
  fromBonus: number;
  /** "not_established" when the wallet records cannot tell bonus, gift and promotional credits apart. */
  bonusOrigin: string | null;
  rateEur: string;
  amountEur: string;
  status: DonationStatus;
  isTest: boolean;
  createdAt: string;
}

export interface CharitySettingsPatch {
  enabled?: boolean;
  /** Decimal text with up to six places, or null to clear. */
  rateEur?: string | null;
  titles?: CharityTexts;
  descriptions?: CharityTexts;
  reportsPath?: string | null;
}

export type CharityAdminError = "forbidden" | "invalid" | "invalid_rate" | "rate_required" | "conflict" | "failed";

const text = (value: unknown): string => (typeof value === "string" ? value : "");

export function parseAdminOverview(value: unknown): { settings: CharityAdminSettings; stats: CharityAdminStats } {
  const source = record(value);
  const s = record(source["settings"]);
  const st = record(source["stats"]);
  const rate = s["rate_eur"];
  const path = s["reports_path"];
  return {
    settings: {
      enabled: s["enabled"] === true,
      ownerAuthorized: s["owner_authorized"] === true,
      rateEur: typeof rate === "string" ? rate : null,
      titles: texts(s["titles"]),
      descriptions: texts(s["descriptions"]),
      hasIllustration: s["has_illustration"] === true,
      reportsPath: typeof path === "string" ? path : null,
      version: wholeNumber(s["version"]),
    },
    stats: {
      donations: wholeNumber(st["donations"]),
      donors: wholeNumber(st["donors"]),
      credits: wholeNumber(st["credits"]),
      fromPurchased: wholeNumber(st["from_purchased"]),
      fromBonus: wholeNumber(st["from_bonus"]),
      amountEur: text(st["amount_eur"]) || "0",
      reversed: wholeNumber(st["reversed"]),
      testDonations: wholeNumber(st["test_donations"]),
      testCredits: wholeNumber(st["test_credits"]),
    },
  };
}

export function parseAdminDonations(value: unknown): CharityAdminDonation[] {
  const rows = record(value)["items"];
  const out: CharityAdminDonation[] = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const r = record(row);
    const id = text(r["id"]);
    if (!id) continue;
    const origin = record(r["origin"])["bonus_balance_origin"];
    out.push({
      id,
      userId: text(r["user_id"]),
      credits: wholeNumber(r["credits"]),
      fromPurchased: wholeNumber(r["from_purchased"]),
      fromBonus: wholeNumber(r["from_bonus"]),
      bonusOrigin: typeof origin === "string" ? origin : null,
      rateEur: text(r["rate_eur"]),
      amountEur: text(r["amount_eur"]),
      status: r["status"] === "reversed" ? "reversed" : "completed",
      isTest: r["is_test"] === true,
      createdAt: text(r["created_at"]),
    });
  }
  return out;
}
