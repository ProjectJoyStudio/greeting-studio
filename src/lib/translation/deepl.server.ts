// ---------------------------------------------------------------------------
// Server-only DeepL client. The API key is read from the server environment
// inside the call and never leaves this module.
// ---------------------------------------------------------------------------

import type { TranslationErrorCode } from "./types";

export class TranslationError extends Error {
  code: TranslationErrorCode;
  constructor(code: TranslationErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

function endpoint(key: string): string {
  // Free-tier keys end with ":fx" and use a separate host.
  return key.endsWith(":fx")
    ? "https://api-free.deepl.com/v2/translate"
    : "https://api.deepl.com/v2/translate";
}

/** Which part of the website asked for a translation; shown with its expense. */
export type TranslationArea = "support" | "catalog" | "other";

/**
 * Provider finance: the expense of one answered DeepL request, recorded once. Both request
 * functions below are the only places DeepL is asked to translate, so support, catalog and every
 * other feature are counted exactly once here. The characters sent are priced in the database with
 * the DeepL price an administrator entered, as it is at this moment; without a price the cost
 * stays unknown. Never interrupts the translation.
 */
async function noteTranslationExpense(texts: string[], area: TranslationArea): Promise<void> {
  try {
    const characters = texts.reduce((sum, text) => sum + Array.from(text).length, 0);
    if (characters <= 0) return;
    const { noteOperationExpense } = await import("@/lib/provider-finance/operations.server");
    await noteOperationExpense({
      source: "translation", key: crypto.randomUUID(), product: area === "other" ? "" : area, provider: "DeepL",
      service: `translation:${area}`, quantity: characters, unit: "character", priceFrom: "translation_settings",
    });
  } catch {
    // The translation itself succeeded; its cost stays unknown.
  }
}

/**
 * Translate a batch of strings into one target language.
 * Order of the returned array matches the input order.
 */
export async function deeplTranslate(
  texts: string[],
  sourceLang: string,
  targetLang: string,
  area: TranslationArea = "other",
): Promise<string[]> {
  const key = process.env.DEEPL_API_KEY;
  if (!key) {
    throw new TranslationError("not_configured", "DeepL API key is not configured.");
  }
  if (texts.length === 0) return [];

  let res: Response;
  try {
    res = await fetch(endpoint(key), {
      method: "POST",
      headers: {
        Authorization: `DeepL-Auth-Key ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        text: texts,
        source_lang: sourceLang,
        target_lang: targetLang,
        preserve_formatting: true,
      }),
    });
  } catch {
    throw new TranslationError("network", "Could not reach the translation service.");
  }

  if (!res.ok) {
    if (res.status === 456) throw new TranslationError("quota_exceeded", "Translation quota exceeded.");
    if (res.status === 401 || res.status === 403) {
      throw new TranslationError("not_configured", "The translation service rejected the credentials.");
    }
    if (res.status === 429 || res.status >= 500) {
      throw new TranslationError("unavailable", "The translation service is temporarily unavailable.");
    }
    throw new TranslationError("unknown", `Translation request failed (${res.status}).`);
  }

  const json = (await res.json()) as { translations?: Array<{ text: string }> };
  const out = json.translations?.map((t) => t.text) ?? [];
  await noteTranslationExpense(texts, area);
  if (out.length !== texts.length) {
    throw new TranslationError("unknown", "Unexpected response from the translation service.");
  }
  return out;
}

/**
 * Translate a batch into one target language and let DeepL detect each source
 * language. The texts are XML: content inside <x>…</x> is returned untouched
 * (links, references, identifiers). Used by customer support; the catalog and
 * ticker keep using deeplTranslate above.
 */
export async function deeplTranslateDetect(
  texts: string[],
  targetLang: string,
  area: TranslationArea = "other",
): Promise<Array<{ text: string; detected: string | null }>> {
  const key = process.env.DEEPL_API_KEY;
  if (!key) {
    throw new TranslationError("not_configured", "DeepL API key is not configured.");
  }
  if (texts.length === 0) return [];

  let res: Response;
  try {
    res = await fetch(endpoint(key), {
      method: "POST",
      headers: {
        Authorization: `DeepL-Auth-Key ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        text: texts,
        target_lang: targetLang,
        preserve_formatting: true,
        tag_handling: "xml",
        ignore_tags: ["x"],
      }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new TranslationError("network", "Could not reach the translation service.");
  }

  if (!res.ok) {
    if (res.status === 456) throw new TranslationError("quota_exceeded", "Translation quota exceeded.");
    if (res.status === 401 || res.status === 403) {
      throw new TranslationError("not_configured", "The translation service rejected the credentials.");
    }
    if (res.status === 429 || res.status >= 500) {
      throw new TranslationError("unavailable", "The translation service is temporarily unavailable.");
    }
    throw new TranslationError("unknown", `Translation request failed (${res.status}).`);
  }

  const json = (await res.json()) as { translations?: Array<{ text: string; detected_source_language?: string }> };
  const out = json.translations?.map((t) => ({ text: t.text, detected: t.detected_source_language ?? null })) ?? [];
  await noteTranslationExpense(texts, area);
  if (out.length !== texts.length) {
    throw new TranslationError("unknown", "Unexpected response from the translation service.");
  }
  return out;
}

/**
 * Characters used and allowed in the current billing period of the DeepL account, as DeepL
 * reports them for the whole account (every Project Joy feature that translates shares it).
 * null when DeepL reports no limit. Free of charge; nothing is translated.
 */
export async function deeplUsage(): Promise<{ used: number; limit: number } | null> {
  const key = process.env.DEEPL_API_KEY;
  if (!key) throw new TranslationError("not_configured", "DeepL API key is not configured.");
  let res: Response;
  try {
    res = await fetch(endpoint(key).replace("/v2/translate", "/v2/usage"), {
      headers: { Authorization: `DeepL-Auth-Key ${key}` }, signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new TranslationError("network", "Could not reach the translation service.");
  }
  if (res.status === 401 || res.status === 403) throw new TranslationError("not_configured", "The translation service rejected the credentials.");
  if (!res.ok) throw new TranslationError("unavailable", `Usage request failed (${res.status}).`);
  const json = (await res.json().catch(() => null)) as { character_count?: unknown; character_limit?: unknown } | null;
  const used = Number(json?.character_count);
  const limit = Number(json?.character_limit);
  return Number.isFinite(used) && Number.isFinite(limit) && limit > 0 ? { used, limit } : null;
}
