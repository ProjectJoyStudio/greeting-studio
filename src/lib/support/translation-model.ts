// Customer support, stage 5: automatic translation. Browser-safe rules and types.
// The original message is never changed; a translation is an extra text shown to a
// reader whose language differs from the one the message was written in.
import type { SupportLang } from "./model";

/** Native names of the six working languages. */
export const SUPPORT_LANG_NAMES: Record<SupportLang, string> = {
  en: "English", ru: "Русский", uk: "Українська", pl: "Polski", de: "Deutsch", fr: "Français",
};

// Links, e-mail addresses, request references, error codes and identifiers are never translated.
const PROTECTED = /(https?:\/\/[^\s<>"']*[^\s<>"'.,;:!?)\]]|www\.[^\s<>"']*[^\s<>"'.,;:!?)\]]|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|\bSUP-\d{1,12}\b|\bPJ-[A-Z0-9]{6}\b|\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b)/gi;

const escapeXml = (text: string): string => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const unescapeXml = (text: string): string =>
  text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** The text as sent to the translation service: protected parts are wrapped so they come back untouched. */
export function protectText(text: string): { xml: string; tokens: string[] } {
  const tokens: string[] = [];
  let xml = "";
  let last = 0;
  for (const match of text.matchAll(PROTECTED)) {
    const at = match.index ?? 0;
    xml += `${escapeXml(text.slice(last, at))}<x>${escapeXml(match[0])}</x>`;
    tokens.push(match[0]);
    last = at + match[0].length;
  }
  return { xml: xml + escapeXml(text.slice(last)), tokens };
}

/** The translated text without the wrappers; null when a protected part did not come back exactly. */
export function restoreText(xml: string, tokens: string[]): string | null {
  const text = unescapeXml(xml.replace(/<\/?x>/g, ""));
  return tokens.every((token) => text.includes(token)) ? text : null;
}

const CYRILLIC: readonly string[] = ["ru", "uk"];

/**
 * Russian or Ukrainian, told apart by the letters only one of them uses (і ї є ґ against
 * ы э ъ ё). null when the text has none of them or has both, so nothing is decided by guessing.
 */
export function cyrillicLanguage(text: string): "ru" | "uk" | null {
  const uk = (text.match(/[іїєґІЇЄҐ]/g) ?? []).length;
  const ru = (text.match(/[ыэъёЫЭЪЁ]/g) ?? []).length;
  if (uk > 0 && ru === 0) return "uk";
  if (ru > 0 && uk === 0) return "ru";
  return null;
}

/**
 * Whether a text is worth sending for translation. `declared` is the language its author
 * works in. Nothing is sent when there are no words, or when the author's and the reader's
 * languages match and the alphabet fits that language; a text written in the other alphabet
 * is sent anyway, and the service detects its real language. Between Russian and Ukrainian
 * the letters decide before the declared language: a Ukrainian text of a customer whose site
 * is in Russian is translated for a Russian-reading employee, and a text already in the
 * reader's language is not sent at all.
 */
export function needsTranslation(text: string, declared: string | null, target: string): boolean {
  const words = text.replace(PROTECTED, " ");
  const cyrillic = (words.match(/[\u0400-\u04FF]/g) ?? []).length;
  const latin = (words.match(/[A-Za-z\u00C0-\u024F]/g) ?? []).length;
  if (cyrillic + latin === 0) return false;
  if (CYRILLIC.includes(target) && cyrillic > latin) {
    const actual = cyrillicLanguage(words);
    if (actual) return actual !== target;
  }
  if (!declared || declared !== target) return true;
  return CYRILLIC.includes(target) ? latin > cyrillic : cyrillic > latin;
}

export const TR_AREAS = ["customer", "internal"] as const;
export type TrArea = (typeof TR_AREAS)[number];
export const TR_PERIODS = ["today", "month", "last30"] as const;
export type TrPeriod = (typeof TR_PERIODS)[number];
export interface TrUsage { chars: number; requests: number; messages: number; failures: number }
export const NO_USAGE: TrUsage = { chars: 0, requests: 0, messages: 0, failures: 0 };

export const TR_LIMIT_MIN = 1000;
export const TR_DAILY_MAX = 100_000_000;
export const TR_MONTHLY_MAX = 1_000_000_000;

export interface SupTranslationSettings {
  enabled: boolean; customerEnabled: boolean; internalEnabled: boolean;
  /** Characters per day / per calendar month (UTC); null = no limit of our own. */
  dailyLimit: number | null; monthlyLimit: number | null;
  /** Price of one million characters, entered by an administrator; null = costs are not shown. */
  price: number | null; currency: string | null;
}
export interface SupTranslationPage {
  settings: SupTranslationSettings;
  connection: {
    configured: boolean; plan: "free" | "pro" | null;
    lastSuccessAt: string | null; lastErrorAt: string | null; lastErrorCode: string | null;
    pausedUntil: string | null; pauseReason: string | null;
  };
  usage: Record<TrPeriod, Record<TrArea, TrUsage>>;
  /** Translations waiting for their next attempt / stored translations. */
  pending: number; stored: number;
}

/** Estimated cost of a number of characters at the entered price; null without a price. */
export function estimatedCost(chars: number, price: number | null): number | null {
  return price === null ? null : Math.round((chars / 1_000_000) * price * 100) / 100;
}
