// Announcement ticker ("Бегущая строка"): client-safe shapes and the rules
// shared by the public ticker, the admin page and the server.
import type { Lang } from "@/lib/i18n/types";

/** The single staff permission that opens the whole ticker section. */
export const TICKER_PERMISSION = "manage_announcement_ticker" as const;

export const TICKER_LANGS: readonly Lang[] = ["en", "ru", "uk", "pl", "de", "fr"];
export const TICKER_CATEGORIES = ["general", "holiday", "promotion", "product_update", "important", "other"] as const;
export type TickerCategory = (typeof TICKER_CATEGORIES)[number];
export const TICKER_STATES = ["draft", "scheduled", "published", "unpublished", "finished"] as const;
export type TickerState = (typeof TICKER_STATES)[number];
export const TICKER_SPEEDS = ["slow", "normal", "fast"] as const;
export const TICKER_HEIGHTS = ["compact", "regular"] as const;
export const TICKER_SPACINGS = ["narrow", "normal", "wide"] as const;
export const TICKER_PAGE_SIZE = 20;
export const TICKER_TEXT_MAX = 500;
export const TICKER_TITLE_MAX = 120;
export const TICKER_LINK_MAX = 300;
/** At most this many messages scroll at once. */
export const TICKER_LIVE_LIMIT = 30;

export type TickerTexts = Partial<Record<Lang, string>>;

/** Announcements are written once, in Russian; the other five languages are translated from it. */
export const TICKER_SOURCE_LANG: Lang = "ru";
export const TICKER_TARGET_LANGS: readonly Lang[] = ["en", "uk", "pl", "de", "fr"];
/** `source` is the mark of the Russian text a translation was made or approved for ("" = not tied to one). */
export type TickerLangMeta = { source: string; origin: "auto" | "manual" };
export type TickerTranslationFailure = { source: string; langs: Lang[]; code: string };
export type TickerTranslationMeta = { langs: Partial<Record<Lang, TickerLangMeta>>; failure: TickerTranslationFailure | null };
export const NO_TICKER_TRANSLATION: TickerTranslationMeta = { langs: {}, failure: null };
export type TickerPublication = "none" | "manual" | "scheduled";

export type TickerMessage = {
  id: string;
  title: string;
  category: string;
  texts: TickerTexts;
  linkPath: string | null;
  publication: TickerPublication;
  startsAt: string | null;
  endsAt: string | null;
  timezone: string | null;
  wasPublished: boolean;
  /** Which source text each translation belongs to, and the last failed attempt. */
  translation: TickerTranslationMeta;
  /** A translation request for this message is running right now. */
  translating: boolean;
  /** Grows with every change of the texts; a translation is saved only for the revision it was made for. */
  revision: number;
  /** What visitors see while the message is on air; null = the stored texts themselves (messages published before snapshots existed). */
  publishedTexts: TickerTexts | null;
  publishedLink: string | null;
  createdAt: string;
  updatedAt: string;
};

export type TickerSettings = {
  enabled: boolean;
  backgroundColor: string;
  textColor: string;
  speed: (typeof TICKER_SPEEDS)[number];
  height: (typeof TICKER_HEIGHTS)[number];
  icon: string;
  spacing: (typeof TICKER_SPACINGS)[number];
  allowDismiss: boolean;
  showPublic: boolean;
  showCabinet: boolean;
  showResults: boolean;
  fallbackLanguage: Lang;
};

export const DEFAULT_TICKER_SETTINGS: TickerSettings = {
  enabled: false,
  backgroundColor: "#5b2a1e",
  textColor: "#fff7e8",
  speed: "normal",
  height: "compact",
  icon: "",
  spacing: "normal",
  allowDismiss: true,
  showPublic: true,
  showCabinet: true,
  showResults: false,
  fallbackLanguage: "en",
};

/** What a visitor's browser receives: display settings and active messages only. */
export type TickerPublicItem = { id: string; texts: TickerTexts; link: string | null };
export type TickerPublic = { settings: Omit<TickerSettings, "enabled">; messages: TickerPublicItem[] };

export type TickerRights = { allowed: boolean; superAdmin: boolean };
export const NO_TICKER_RIGHTS: TickerRights = { allowed: false, superAdmin: false };

export const TICKER_ERRORS = [
  "forbidden", "not_found", "invalid", "empty_text", "bad_link", "bad_schedule",
  "bad_timezone", "low_contrast", "fallback_missing", "unavailable",
  "no_source", "translation_busy", "translation_stale", "translation_outdated",
] as const;
export type TickerErrorCode = (typeof TICKER_ERRORS)[number];
export const tickerErrorCode = (message: string): TickerErrorCode =>
  (TICKER_ERRORS as readonly string[]).includes(message) ? (message as TickerErrorCode) : "unavailable";

/**
 * The state of a message at a moment, derived only from its stored
 * publication rule. Nothing has to run for a period to start or end.
 */
export function tickerStateOf(
  m: Pick<TickerMessage, "publication" | "startsAt" | "endsAt" | "wasPublished">,
  now: number,
): TickerState {
  if (m.publication === "manual") return "published";
  if (m.publication === "scheduled") {
    const start = m.startsAt ? Date.parse(m.startsAt) : NaN;
    if (!Number.isFinite(start)) return "draft";
    if (now < start) return "scheduled";
    const end = m.endsAt ? Date.parse(m.endsAt) : NaN;
    return Number.isFinite(end) && now >= end ? "finished" : "published";
  }
  return m.wasPublished ? "unpublished" : "draft";
}

/** One line of text: no control characters, no line breaks, single spaces. Emoji are kept as typed. */
export function cleanTickerText(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").replace(/ {2,}/g, " ").trim().slice(0, TICKER_TEXT_MAX);
}

/** The text a visitor reading `lang` sees: their language, else the fallback language, else nothing. */
export function effectiveTickerText(texts: TickerTexts, lang: Lang, fallback: Lang): string {
  const own = (texts[lang] ?? "").trim();
  return own || (texts[fallback] ?? "").trim();
}

/** Languages without a text of their own. */
export const missingTickerLangs = (texts: TickerTexts): Lang[] =>
  TICKER_LANGS.filter((lang) => !(texts[lang] ?? "").trim());

/** A message may be shown only when the fallback language has a text, so no visitor gets an empty line. */
export const tickerPublishable = (texts: TickerTexts, fallback: Lang): boolean =>
  (texts[fallback] ?? "").trim().length > 0;

/**
 * An optional link may only lead to a page of this site: a path that starts
 * with one slash. Anything with a scheme, a host or an admin/API target is refused.
 */
export function tickerLinkProblem(path: string): boolean {
  if (path.length === 0 || path.length > TICKER_LINK_MAX) return true;
  if (!path.startsWith("/") || path.startsWith("//")) return true;
  // eslint-disable-next-line no-control-regex
  if (/[\\\s\u0000-\u001f\u007f<>"'`]/.test(path)) return true;
  const lower = path.toLowerCase();
  return lower === "/admin" || lower.startsWith("/admin/") || lower === "/api" || lower.startsWith("/api/") || lower.startsWith("/_");
}

const channel = (hex: string, at: number): number => {
  const v = parseInt(hex.slice(at, at + 2), 16) / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const luminance = (hex: string): number => 0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5);

export const isTickerColor = (value: string): boolean => /^#[0-9a-f]{6}$/.test(value);
/** WCAG contrast ratio of two #rrggbb colours (1–21). */
export function tickerContrast(a: string, b: string): number {
  if (!isTickerColor(a) || !isTickerColor(b)) return 1;
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
/** Text must stay readable on its background. */
export const TICKER_MIN_CONTRAST = 4.5;

export type TickerLocation = "public" | "cabinet" | "results";

const PUBLIC_PAGES = ["/", "/about", "/contact", "/pricing", "/calendar", "/daily", "/showcase", "/memory-book", "/memory-book-instructions", "/catalog"];
const CABINET_PAGES = ["/dashboard", "/dashboard/profile", "/dashboard/settings", "/dashboard/notifications"];
const RESULT_PAGES = ["/dashboard/cards", "/dashboard/live-cards", "/dashboard/video-greetings", "/dashboard/orders", "/dashboard/favorites"];

/**
 * Which location group a page belongs to; null = the ticker never shows
 * there (editors, viewers, payment, uploads, sign-in and every admin page).
 * Pages are listed explicitly, so a new page shows no ticker until it is added.
 */
export function tickerLocationOf(pathname: string): TickerLocation | null {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (PUBLIC_PAGES.includes(path) || path.startsWith("/catalog/")) return "public";
  if (CABINET_PAGES.includes(path)) return "cabinet";
  if (RESULT_PAGES.includes(path) || path === "/dashboard/memory-books" || path.startsWith("/dashboard/memory-books/")) return "results";
  return null;
}

export const tickerShownAt = (
  s: Pick<TickerSettings, "showPublic" | "showCabinet" | "showResults">, location: TickerLocation,
): boolean => (location === "public" ? s.showPublic : location === "cabinet" ? s.showCabinet : s.showResults);

// ---- Schedule times ---------------------------------------------------------
// The administrator types a wall-clock date and time in a named time zone;
// the stored value is the exact instant. Intl supplies the zone rules, so
// daylight-saving changes need no table here.

export function isTickerTimezone(zone: string): boolean {
  if (!zone || zone.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

function wallClock(ms: number, zone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(new Date(ms));
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  return Date.UTC(n("year"), n("month") - 1, n("day"), n("hour") % 24, n("minute"));
}

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** "2026-12-24T09:00" in a zone → the instant as ISO, or null when the input is not a real date or zone. */
export function zonedLocalToIso(local: string, zone: string): string | null {
  const m = LOCAL.exec(local);
  if (!m || !isTickerTimezone(zone)) return null;
  const [y, mo, d, h, mi] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])];
  const wanted = Date.UTC(y, mo - 1, d, h, mi);
  if (new Date(wanted).getUTCDate() !== d || mo < 1 || mo > 12 || h > 23 || mi > 59) return null;
  let instant = wanted - (wallClock(wanted, zone) - wanted);
  // A second pass settles times next to a daylight-saving change.
  instant = wanted - (wallClock(instant, zone) - instant);
  return new Date(instant).toISOString();
}

/** The instant as the wall-clock "YYYY-MM-DDTHH:mm" of a zone, for a date-time field. */
export function isoToZonedLocal(iso: string, zone: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms) || !isTickerTimezone(zone)) return "";
  return new Date(wallClock(ms, zone)).toISOString().slice(0, 16);
}

// ---- Translations -----------------------------------------------------------
// The Russian text is the source. Each translation remembers the mark of the
// Russian text it was made for, so a translation of an earlier wording is
// recognised as outdated and is never shown next to the new Russian text.

/** A short stable mark of a source text (not a secret, only an equality check). */
export function tickerSourceMark(text: string): string {
  const value = cleanTickerText(text);
  if (!value) return "";
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(36)}-${(h1 >>> 0).toString(36)}-${value.length}`;
}

export type TickerLangState = "source" | "none" | "ready" | "outdated";

/** State of one language of a message. Without a Russian text nothing is tracked: every filled language is its own text. */
export function tickerLangStateOf(texts: TickerTexts, meta: TickerTranslationMeta, lang: Lang): TickerLangState {
  const mark = tickerSourceMark(texts[TICKER_SOURCE_LANG] ?? "");
  if (mark && lang === TICKER_SOURCE_LANG) return "source";
  if (!(texts[lang] ?? "").trim()) return "none";
  if (!mark) return "ready";
  const own = meta.langs[lang];
  return !own || own.source === "" || own.source === mark ? "ready" : "outdated";
}

export type TickerTranslationState = "not_needed" | "not_translated" | "in_progress" | "ready" | "failed" | "outdated";

/** State of the whole language set of a message. */
export function tickerTranslationStateOf(m: Pick<TickerMessage, "texts" | "translation" | "translating">): TickerTranslationState {
  const mark = tickerSourceMark(m.texts[TICKER_SOURCE_LANG] ?? "");
  if (!mark) return "not_needed";
  if (m.translating) return "in_progress";
  const states = TICKER_TARGET_LANGS.map((lang) => tickerLangStateOf(m.texts, m.translation, lang));
  const complete = states.every((s) => s === "ready");
  if (!complete && m.translation.failure?.source === mark) return "failed";
  if (states.includes("outdated")) return "outdated";
  return complete ? "ready" : "not_translated";
}

/** The texts that belong to the current Russian text: outdated translations are left out. */
export function tickerCurrentTexts(texts: TickerTexts, meta: TickerTranslationMeta): TickerTexts {
  const out: TickerTexts = {};
  for (const lang of TICKER_LANGS) {
    const text = (texts[lang] ?? "").trim();
    if (text && tickerLangStateOf(texts, meta, lang) !== "outdated") out[lang] = text;
  }
  return out;
}

/**
 * The translation record after a save. A translation the administrator typed
 * or explicitly kept belongs to the new Russian text; an untouched one keeps
 * the mark of the text it was made for, so it turns outdated when Russian changed.
 */
export function nextTickerTranslation(
  before: Pick<TickerMessage, "texts" | "translation"> | null,
  texts: TickerTexts,
  kept: readonly Lang[],
): TickerTranslationMeta {
  const mark = tickerSourceMark(texts[TICKER_SOURCE_LANG] ?? "");
  const earlier = tickerSourceMark(before?.texts[TICKER_SOURCE_LANG] ?? "");
  const langs: TickerTranslationMeta["langs"] = {};
  for (const lang of TICKER_TARGET_LANGS) {
    const text = cleanTickerText(texts[lang] ?? "");
    if (!text) continue;
    const previous = before?.translation.langs[lang];
    const typed = text !== cleanTickerText(before?.texts[lang] ?? "");
    if (typed) langs[lang] = { source: mark, origin: "manual" };
    else if (kept.includes(lang)) langs[lang] = { source: mark, origin: previous?.origin ?? "manual" };
    else langs[lang] = previous ?? { source: earlier, origin: "manual" };
  }
  const failure = before?.translation.failure ?? null;
  return { langs, failure: failure && failure.source === mark ? failure : null };
}

/**
 * Languages a translation request fills. An ordinary request fills what is
 * missing and refreshes outdated automatic translations; a translation the
 * administrator corrected by hand is replaced only when `replace` is asked for.
 */
export function tickerTranslationTargets(
  texts: TickerTexts, meta: TickerTranslationMeta, langs: readonly Lang[] | null, replace: boolean,
): Lang[] {
  if (!tickerSourceMark(texts[TICKER_SOURCE_LANG] ?? "")) return [];
  return TICKER_TARGET_LANGS.filter((lang) => {
    if (langs && !langs.includes(lang)) return false;
    if (replace) return true;
    const state = tickerLangStateOf(texts, meta, lang);
    return state === "none" || (state === "outdated" && meta.langs[lang]?.origin === "auto");
  });
}

const digits = (text: string): string => (text.match(/\d+/g) ?? []).sort().join(" ");
const pictographs = (text: string): string => (text.match(/\p{Extended_Pictographic}/gu) ?? []).sort().join("");
/** True when a translation does not carry the same numbers and emoji as its source: it needs a human look. */
export const tickerFidelityDoubt = (source: string, translated: string): boolean =>
  digits(source) !== digits(translated) || pictographs(source) !== pictographs(translated);

/** A message on air whose saved texts or link differ from what visitors see: the edit waits for an explicit publication. */
export function tickerPendingChanges(m: Pick<TickerMessage, "texts" | "translation" | "linkPath" | "publishedTexts" | "publishedLink">): boolean {
  if (!m.publishedTexts) return false;
  const current = tickerCurrentTexts(m.texts, m.translation);
  if ((m.linkPath ?? "") !== (m.publishedLink ?? "")) return true;
  return TICKER_LANGS.some((lang) => (current[lang] ?? "") !== (m.publishedTexts?.[lang] ?? "").trim());
}
