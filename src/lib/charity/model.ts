// JOY charity donation box: shapes shared by the website and the server. No money values reach customers.

import type { Lang } from "@/lib/i18n/types";

const LANG_CODES: readonly Lang[] = ["en", "ru", "uk", "pl", "de", "fr"];

export type CharityTexts = Partial<Record<Lang, string>>;

/** What every visitor may see: the current collection in credits and the box texts. Never money. */
export interface CharityPublicState {
  /** Credits of the current collection (not the lifetime total). */
  collectionCredits: number;
  /** Target of the current collection in credits; null until an administrator sets one. */
  collectionTarget: number | null;
  /** True only when the value of a credit and the collection target are set, the switch is on and the owner authorized donations. */
  open: boolean;
  titles: CharityTexts;
  descriptions: CharityTexts;
  /** Further customer-facing information, shown on the public reports page. */
  infos: CharityTexts;
  /** Set once an administrator has replaced the built-in illustration. */
  illustrationVersion: number | null;
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

export function texts(value: unknown): CharityTexts {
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
const targetOf = (value: unknown): number | null => (wholeNumber(value) > 0 ? wholeNumber(value) : null);

export function parsePublicState(value: unknown): CharityPublicState {
  const source = record(value);
  const version = source["illustration_version"];
  return {
    collectionCredits: wholeNumber(source["collection_credits"]),
    collectionTarget: targetOf(source["collection_target"]),
    open: source["open"] === true,
    titles: texts(source["titles"]),
    descriptions: texts(source["descriptions"]),
    infos: texts(source["infos"]),
    illustrationVersion: typeof version === "number" ? version : null,
  };
}

/**
 * How far the current collection is, in whole percent. The target is a threshold, not a limit:
 * a collection may hold more than its target, and the indicator then stays at 100.
 * Null while no target is set — an unknown target is never shown as progress.
 */
export function collectionProgress(collected: number, target: number | null): number | null {
  if (target === null || target <= 0) return null;
  return Math.min(100, Math.max(0, Math.floor((collected / target) * 100)));
}

/** Credits still missing to reach the target; 0 once it is reached, null without a target. */
export function collectionRemaining(collected: number, target: number | null): number | null {
  if (target === null || target <= 0) return null;
  return Math.max(0, target - collected);
}

/** The text of the visitor's language, then English, then any language that has one. */
export function textIn(value: CharityTexts, lang: Lang): string {
  return value[lang] ?? value.en ?? LANG_CODES.map((code) => value[code]).find((text) => Boolean(text)) ?? "";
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

// ---- The administrative section (Order 34.1) ----

export interface CharityAdminSettings {
  enabled: boolean;
  ownerAuthorized: boolean;
  /** Exact decimal as text, e.g. "0.050000"; null while no value is set. */
  rateEur: string | null;
  /** Target of the next collection in credits; null while none is set. */
  collectionTarget: number | null;
  titles: CharityTexts;
  descriptions: CharityTexts;
  infos: CharityTexts;
  hasIllustration: boolean;
  illustrationVersion: number;
  version: number;
}

export interface CharityCurrentCollection {
  id: string;
  number: number;
  targetCredits: number | null;
  collectedCredits: number;
  openedAt: string;
}

export interface CharitySettingsPatch {
  enabled?: boolean;
  /** Decimal text with up to six places, or null to clear. */
  rateEur?: string | null;
  /** Whole credits, or null to clear. */
  collectionTarget?: number | null;
  titles?: CharityTexts;
  descriptions?: CharityTexts;
  infos?: CharityTexts;
}

export type CharityAdminError =
  | "forbidden" | "invalid" | "invalid_rate" | "invalid_target" | "rate_required" | "target_required" | "conflict" | "failed";

/** The accepted range and precision of the value of one credit, as the database checks it. */
export const RATE_RULE = { min: "0.000001", max: "1000", decimals: 6 } as const;
export const TARGET_MAX = 1_000_000_000;

const text = (value: unknown): string => (typeof value === "string" ? value : "");

export function parseCurrentCollection(value: unknown): CharityCurrentCollection | null {
  const c = record(value);
  const id = text(c["id"]);
  if (!id) return null;
  return {
    id,
    number: wholeNumber(c["number"]),
    targetCredits: targetOf(c["target_credits"]),
    collectedCredits: wholeNumber(c["collected_credits"]),
    openedAt: text(c["opened_at"]),
  };
}

export function parseAdminOverview(value: unknown): { settings: CharityAdminSettings; current: CharityCurrentCollection | null } {
  const source = record(value);
  const s = record(source["settings"]);
  const rate = s["rate_eur"];
  return {
    settings: {
      enabled: s["enabled"] === true,
      ownerAuthorized: s["owner_authorized"] === true,
      rateEur: typeof rate === "string" ? rate : null,
      collectionTarget: targetOf(s["collection_target"]),
      titles: texts(s["titles"]),
      descriptions: texts(s["descriptions"]),
      infos: texts(s["infos"]),
      hasIllustration: s["has_illustration"] === true,
      illustrationVersion: wholeNumber(s["illustration_version"]),
      version: wholeNumber(s["version"]),
    },
    current: parseCurrentCollection(source["current"]),
  };
}

/** The four things donations need. The owner's authorization is never set by the website. */
export function donationPrerequisites(s: Pick<CharityAdminSettings, "rateEur" | "collectionTarget" | "enabled" | "ownerAuthorized">) {
  return { rate: s.rateEur !== null, target: s.collectionTarget !== null, enabled: s.enabled, owner: s.ownerAuthorized };
}
