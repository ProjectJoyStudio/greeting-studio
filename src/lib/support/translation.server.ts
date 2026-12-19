// Customer support, stage 5: automatic translation with the existing DeepL integration.
// Server only. Translations are stored by original and target language and reused; the
// original text is never changed. Loading a conversation never waits for the provider:
// it returns what is stored and marks the rest as waiting; the reader's page then asks
// runTranslations, which claims the waiting texts in the database (so a refresh or a
// second tab cannot send the same text twice) and makes one provider request.
// Only message text is sent — no identifiers, names, attachments or credentials.
import { TranslationError } from "@/lib/translation/deepl.server";
import { DEEPL_TARGET } from "@/lib/translation/types";
import type { SupNote } from "./admin-model";
import { isSupportLang, type SupportLang, type SupportMessage, type SupportTranslation } from "./model";
import {
  needsTranslation, NO_USAGE, protectText, restoreText, TR_AREAS, TR_PERIODS,
  type SupTranslationPage, type SupTranslationSettings, type TrArea, type TrPeriod, type TrUsage,
} from "./translation-model";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function service(): Promise<any> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

/** message = a customer conversation; chat = the internal staff chat; note = an internal note on a request. */
export type TrKind = "message" | "chat" | "note";
export interface TrSource { id: string; body: string; declared: string | null }

/** The working language of support employees: their own choice, else the account language, else English. */
export async function languagesOf(userIds: string[]): Promise<Map<string, SupportLang>> {
  const ids = [...new Set(userIds)];
  const out = new Map<string, SupportLang>();
  if (!ids.length) return out;
  const db = await service();
  const chosen = await db.from("support_staff_languages").select("user_id, language").in("user_id", ids);
  for (const row of (chosen.data ?? []) as Array<{ user_id: string; language: string }>) {
    if (isSupportLang(row.language)) out.set(row.user_id, row.language);
  }
  const rest = ids.filter((id) => !out.has(id));
  if (rest.length) {
    const profiles = await db.from("profiles").select("id, preferred_language").in("id", rest);
    for (const row of (profiles.data ?? []) as Array<{ id: string; preferred_language: string | null }>) {
      if (isSupportLang(row.preferred_language)) out.set(row.id, row.preferred_language);
    }
  }
  return out;
}
export async function staffLanguage(userId: string): Promise<SupportLang> {
  try { return (await languagesOf([userId])).get(userId) ?? "en"; } catch { return "en"; }
}

/**
 * Stored translations of these texts into the reader's language; texts that need one and have
 * none are queued. Returns nothing when translation is switched off, and never throws: without
 * a translation the original is shown.
 */
async function translationsFor(kind: TrKind, scopeId: string, target: SupportLang, sources: TrSource[]): Promise<Map<string, SupportTranslation>> {
  const out = new Map<string, SupportTranslation>();
  try {
    const usable = sources.filter((s) => s.body.trim());
    if (!usable.length) return out;
    const db = await service();
    const area: TrArea = kind === "message" ? "customer" : "internal";
    const set = await db.from("support_translation_settings").select("enabled, customer_enabled, internal_enabled, paused_until").maybeSingle();
    if (set.error || !set.data?.enabled || !(area === "customer" ? set.data.customer_enabled : set.data.internal_enabled)) return out;
    const paused = Boolean(set.data.paused_until && Date.parse(set.data.paused_until) > Date.now());
    const found = await db.from("support_translations").select("source_id, status, body, detected_lang, attempts, next_attempt_at")
      .eq("source_kind", kind).eq("target_lang", target).in("source_id", usable.map((s) => s.id));
    if (found.error) return out;
    const known = new Map<string, { status: string; body: string | null; detected_lang: string | null; attempts: number; next_attempt_at: string }>();
    for (const row of (found.data ?? []) as Array<{ source_id: string; status: string; body: string | null; detected_lang: string | null; attempts: number; next_attempt_at: string }>) {
      known.set(row.source_id, row);
    }
    const fresh = usable.filter((s) => !known.has(s.id) && needsTranslation(s.body, s.declared, target));
    if (fresh.length && !paused) {
      const added = await db.from("support_translations").upsert(
        fresh.map((s) => ({ source_kind: kind, source_id: s.id, target_lang: target, scope_id: scopeId, area })),
        { onConflict: "source_kind,source_id,target_lang", ignoreDuplicates: true },
      );
      if (!added.error) for (const s of fresh) out.set(s.id, { state: "pending", due: true });
    }
    for (const [id, row] of known) {
      if (row.status === "done" && row.body) out.set(id, { state: "done", text: row.body, from: row.detected_lang });
      else if (row.status === "pending") {
        const due = !paused && Date.parse(row.next_attempt_at) <= Date.now();
        out.set(id, row.attempts >= 3 ? { state: "failed", due } : { state: "pending", due });
      }
    }
  } catch (err) {
    console.error("Customer support: translations could not be read; originals are shown.", err);
  }
  return out;
}

/**
 * A page of a customer conversation with translations for its reader. A customer gets the
 * support team's replies in their language; a staff member gets everything they did not
 * write themselves in their working language.
 */
export async function translateRequestMessages(reader: { customer: SupportLang } | { staff: string }, requestId: string, messages: SupportMessage[]): Promise<SupportMessage[]> {
  try {
    const wanted = messages.filter((m) => m.body.trim() && ("customer" in reader ? m.author === "operator" : m.author === "customer" || m.author === "operator" || m.author === "assistant"));
    if (!wanted.length) return messages;
    const db = await service();
    const meta = await db.from("support_messages").select("id, author_id, language").eq("request_id", requestId).in("id", wanted.map((m) => m.id));
    if (meta.error) return messages;
    const info = new Map<string, { author_id: string | null; language: string | null }>();
    for (const row of (meta.data ?? []) as Array<{ id: string; author_id: string | null; language: string | null }>) info.set(row.id, row);
    const request = await db.from("support_requests").select("language").eq("id", requestId).maybeSingle();
    const staffId = "staff" in reader ? reader.staff : null;
    const target = "customer" in reader ? reader.customer : await staffLanguage(reader.staff);
    const authors = await languagesOf(wanted.filter((m) => m.author === "operator").map((m) => info.get(m.id)?.author_id).filter((id): id is string => Boolean(id)));
    const sources: TrSource[] = [];
    for (const m of wanted) {
      const row = info.get(m.id);
      if (!row || (staffId && row.author_id === staffId)) continue;
      // The AI assistant writes in the customer's language; customers read its answers as written.
      const declared = m.author === "customer" || m.author === "assistant" ? (row.language ?? request.data?.language ?? null) : (row.author_id ? authors.get(row.author_id) ?? null : null);
      sources.push({ id: m.id, body: m.body, declared });
    }
    const found = await translationsFor("message", requestId, target, sources);
    return messages.map((m) => { const translation = found.get(m.id); return translation ? { ...m, translation } : m; });
  } catch (err) {
    console.error("Customer support: translation of a conversation failed; originals are shown.", err);
    return messages;
  }
}

/** Internal notes of a request in the reader's working language (own notes stay as written). */
export async function translateNotes(viewer: string, requestId: string, notes: SupNote[]): Promise<SupNote[]> {
  try {
    const others = notes.filter((n) => n.authorId !== viewer && n.body.trim());
    if (!others.length) return notes;
    const authors = await languagesOf(others.map((n) => n.authorId));
    const found = await translationsFor("note", requestId, await staffLanguage(viewer),
      others.map((n) => ({ id: n.id, body: n.body, declared: authors.get(n.authorId) ?? null })));
    return notes.map((n) => { const translation = found.get(n.id); return translation ? { ...n, translation } : n; });
  } catch { return notes; }
}

/** Internal chat messages in the reader's working language: only the languages actually read are ever requested. */
export async function translateChat(viewer: string, chatId: string, rows: Array<{ id: string; authorId: string; body: string }>): Promise<Map<string, SupportTranslation>> {
  try {
    const others = rows.filter((r) => r.authorId !== viewer && r.body.trim());
    if (!others.length) return new Map();
    const authors = await languagesOf(others.map((r) => r.authorId));
    return await translationsFor("chat", chatId, await staffLanguage(viewer),
      others.map((r) => ({ id: r.id, body: r.body, declared: authors.get(r.authorId) ?? null })));
  } catch { return new Map(); }
}

/** How long translation pauses after a provider answer, in seconds. Communication itself is never paused. */
const PAUSE: Record<string, number> = { quota_exceeded: 6 * 3600, not_configured: 30 * 60, unavailable: 120 };

export interface TrRun { done: Array<{ id: string; text: string | null }>; retryIn: number | null }

/**
 * One provider request for the waiting translations of one conversation and language.
 * `done` holds the finished ones (text null = same language, nothing to show); `retryIn`
 * says when asking again makes sense after a temporary failure.
 */
export async function runTranslations(kind: TrKind, scopeId: string, target: SupportLang): Promise<TrRun> {
  const db = await service();
  const claim = await db.rpc("support_translation_claim", { _kind: kind, _scope: scopeId, _target: target, _limit: 20, _max_chars: 30000 });
  const claimed = claim.data as { state?: string; token?: string; rows?: Array<{ id: string; body: string }> } | null;
  if (claim.error || !claimed?.token || !claimed.rows?.length) return { done: [], retryIn: null };
  const prepared = claimed.rows.map((row) => ({ id: row.id, ...protectText(row.body) }));
  let results: Array<{ id: string; text?: string; detected?: string | null; skip?: boolean }> = [];
  let error: string | null = null;
  try {
    const { deeplTranslateDetect } = await import("@/lib/translation/deepl.server");
    const answers = await deeplTranslateDetect(prepared.map((p) => p.xml), DEEPL_TARGET[target], "support");
    results = prepared.map((p, index) => {
      const answer = answers[index];
      const text = answer ? restoreText(answer.text, p.tokens) : null;
      return text === null ? { id: p.id, skip: true } : { id: p.id, text, detected: answer?.detected ?? null };
    });
  } catch (err) {
    error = err instanceof TranslationError ? err.code : "unknown";
    console.error(`Customer support: translation request failed (${error}); originals are shown.`, err instanceof Error ? err.message : err);
  }
  const pause = error ? PAUSE[error] ?? 0 : 0;
  const saved = await db.rpc("support_translation_finish", { _token: claimed.token, _results: results, _error: error, _pause_seconds: pause });
  if (saved.error) {
    console.error("Customer support: a translation result could not be stored.", saved.error);
    return { done: [], retryIn: null };
  }
  if (error) return { done: [], retryIn: pause > 120 ? null : pause + 75 };
  return {
    retryIn: null,
    done: results.map((r) => ({
      id: r.id,
      text: r.skip || !r.text?.trim() || (r.detected ?? "").slice(0, 2).toLowerCase() === target ? null : r.text,
    })),
  };
}

const number = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value));

/** Translation Settings: configuration, the state of the existing DeepL connection and usage. Admin and Super Admin only (checked by the caller). */
export async function loadTranslationPage(): Promise<SupTranslationPage> {
  const db = await service();
  const row = await db.from("support_translation_settings")
    .select("enabled, customer_enabled, internal_enabled, daily_char_limit, monthly_char_limit, price_per_million, price_currency, paused_until, pause_reason, last_success_at, last_error_at, last_error_code")
    .maybeSingle();
  const stats = await db.rpc("support_translation_stats");
  if (row.error || !row.data || stats.error || !stats.data) throw new Error("unavailable");
  const s = row.data;
  const settings: SupTranslationSettings = {
    enabled: s.enabled === true, customerEnabled: s.customer_enabled === true, internalEnabled: s.internal_enabled === true,
    dailyLimit: number(s.daily_char_limit), monthlyLimit: number(s.monthly_char_limit), price: number(s.price_per_million), currency: s.price_currency ?? null,
  };
  const empty = (): Record<TrArea, TrUsage> => ({ customer: { ...NO_USAGE }, internal: { ...NO_USAGE } });
  const usage: Record<TrPeriod, Record<TrArea, TrUsage>> = { today: empty(), month: empty(), last30: empty() };
  const data = stats.data as { usage?: Array<{ period: string; area: string; chars: number; requests: number; messages: number; failures: number }>; pending?: number; stored?: number };
  for (const u of data.usage ?? []) {
    const period = (TR_PERIODS as readonly string[]).includes(u.period) ? (u.period as TrPeriod) : null;
    const area = (TR_AREAS as readonly string[]).includes(u.area) ? (u.area as TrArea) : null;
    if (period && area) usage[period][area] = { chars: Number(u.chars), requests: Number(u.requests), messages: Number(u.messages), failures: Number(u.failures) };
  }
  const key = process.env["DEEPL_API_KEY"];
  return {
    settings, usage, pending: Number(data.pending ?? 0), stored: Number(data.stored ?? 0),
    connection: {
      configured: Boolean(key), plan: key ? (key.endsWith(":fx") ? "free" : "pro") : null,
      lastSuccessAt: s.last_success_at ?? null, lastErrorAt: s.last_error_at ?? null, lastErrorCode: s.last_error_code ?? null,
      pausedUntil: s.paused_until && Date.parse(s.paused_until) > Date.now() ? s.paused_until : null, pauseReason: s.pause_reason ?? null,
    },
  };
}
