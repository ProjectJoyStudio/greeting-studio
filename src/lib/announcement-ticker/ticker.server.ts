// Announcement ticker: the only place that reads or writes its two tables.
// Both tables are closed to browsers, so every caller comes through here and
// every management call is authorized by requireTicker first.
import type { Lang } from "@/lib/i18n/types";
import {
  DEFAULT_TICKER_SETTINGS,
  NO_TICKER_RIGHTS,
  NO_TICKER_TRANSLATION,
  TICKER_SOURCE_LANG,
  TICKER_TARGET_LANGS,
  TICKER_TEXT_MAX,
  nextTickerTranslation,
  tickerCurrentTexts,
  tickerFidelityDoubt,
  tickerSourceMark,
  tickerTranslationTargets,
  TICKER_LANGS,
  TICKER_LIVE_LIMIT,
  TICKER_MIN_CONTRAST,
  TICKER_PAGE_SIZE,
  TICKER_PERMISSION,
  cleanTickerText,
  isTickerTimezone,
  tickerContrast,
  tickerLinkProblem,
  tickerPublishable,
  tickerStateOf,
  zonedLocalToIso,
  type TickerMessage,
  type TickerPublic,
  type TickerPublication,
  type TickerRights,
  type TickerSettings,
  type TickerState,
  type TickerTexts,
  type TickerTranslationMeta,
} from "./model";

async function service() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

const COLUMNS = "id, title, category, texts, link_path, publication, starts_at, ends_at, schedule_timezone, was_published, translation_meta, content_revision, translation_started_at, published_texts, published_link_path, created_at, updated_at";

/** A translation request that has not answered within this time is treated as abandoned. */
const TRANSLATION_LEASE_MS = 3 * 60_000;

type Row = {
  id: string; title: string; category: string; texts: unknown; link_path: string | null; publication: string;
  starts_at: string | null; ends_at: string | null; schedule_timezone: string | null; was_published: boolean;
  translation_meta: unknown; content_revision: number; translation_started_at: string | null;
  published_texts: unknown; published_link_path: string | null;
  created_at: string; updated_at: string;
};

function textsOf(value: unknown): TickerTexts {
  const out: TickerTexts = {};
  if (!value || typeof value !== "object") return out;
  const record = value as Record<string, unknown>;
  for (const lang of TICKER_LANGS) {
    const text = record[lang];
    if (typeof text === "string" && text.trim()) out[lang] = text;
  }
  return out;
}

function translationOf(value: unknown): TickerTranslationMeta {
  if (!value || typeof value !== "object") return NO_TICKER_TRANSLATION;
  const record = value as { langs?: unknown; failure?: unknown };
  const langs: TickerTranslationMeta["langs"] = {};
  const stored = record.langs && typeof record.langs === "object" ? (record.langs as Record<string, unknown>) : {};
  for (const lang of TICKER_TARGET_LANGS) {
    const entry = stored[lang] as { source?: unknown; origin?: unknown } | undefined;
    if (entry && typeof entry.source === "string") langs[lang] = { source: entry.source, origin: entry.origin === "auto" ? "auto" : "manual" };
  }
  const f = record.failure as { source?: unknown; langs?: unknown; code?: unknown } | null | undefined;
  const failure = f && typeof f.source === "string" && typeof f.code === "string" && Array.isArray(f.langs)
    ? { source: f.source, code: f.code, langs: TICKER_TARGET_LANGS.filter((lang) => (f.langs as unknown[]).includes(lang)) }
    : null;
  return { langs, failure };
}

const messageOf = (r: Row): TickerMessage => ({
  id: r.id,
  title: r.title,
  category: r.category,
  texts: textsOf(r.texts),
  linkPath: r.link_path,
  publication: (r.publication === "manual" || r.publication === "scheduled" ? r.publication : "none") as TickerPublication,
  startsAt: r.starts_at,
  endsAt: r.ends_at,
  timezone: r.schedule_timezone,
  wasPublished: r.was_published,
  translation: translationOf(r.translation_meta),
  translating: r.translation_started_at !== null && Date.now() - Date.parse(r.translation_started_at) < TRANSLATION_LEASE_MS,
  revision: r.content_revision,
  publishedTexts: r.published_texts === null || r.published_texts === undefined ? null : textsOf(r.published_texts),
  publishedLink: r.published_link_path,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/** What visitors read for a message that is on air: the published snapshot, or the stored texts of an earlier publication. */
const visibleOf = (m: TickerMessage): { texts: TickerTexts; link: string | null } =>
  m.publishedTexts ? { texts: m.publishedTexts, link: m.publishedLink } : { texts: m.texts, link: m.linkPath };

// ---- Rights -----------------------------------------------------------------

/** Rights of one signed-in user, read fresh on every request. Unreadable rights are no rights. */
export async function tickerRights(userId: string): Promise<TickerRights> {
  try {
    const { staffStanding } = await import("@/lib/admin/generators/permissions.server");
    const standing = await staffStanding(userId);
    if (standing.superAdmin) return { allowed: true, superAdmin: true };
    if (!standing.role) return NO_TICKER_RIGHTS;
    return { allowed: standing.permissions.includes(TICKER_PERMISSION), superAdmin: false };
  } catch (err) {
    console.error("Announcement ticker rights could not be read; nothing is allowed.", err);
    return NO_TICKER_RIGHTS;
  }
}

async function audit(actor: string, action: string, entityId: string | null, previous: unknown, next: unknown): Promise<void> {
  try {
    const { recordAdminAction } = await import("@/lib/admin/deleted-cards.server");
    await recordAdminAction({
      actorUserId: actor, action: `announcement_ticker.${action}`,
      entityType: entityId ? "announcement_ticker_message" : "announcement_ticker_settings",
      entityId, previous, next,
    });
  } catch (err) {
    console.error("Announcement ticker audit entry was not written:", err);
  }
}

/** Throws "forbidden" (and records the attempt) unless the caller may manage the ticker. */
export async function requireTicker(userId: string, attempted: string): Promise<TickerRights> {
  const rights = await tickerRights(userId);
  if (!rights.allowed) {
    await audit(userId, "access_denied", null, null, { attempted, result: "refused" });
    throw new Error("forbidden");
  }
  return rights;
}

export async function listTickerGrants() {
  const { listStaffGrants } = await import("@/lib/admin/generators/permissions.server");
  return listStaffGrants([TICKER_PERMISSION]);
}

export async function setTickerGrant(actor: string, userId: string, grant: boolean): Promise<void> {
  const { setStaffGrant } = await import("@/lib/admin/generators/permissions.server");
  await setStaffGrant(actor, userId, TICKER_PERMISSION, grant, "ticker");
}

// ---- Settings ---------------------------------------------------------------

const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;

export async function readTickerSettings(): Promise<TickerSettings> {
  const db = await service();
  const { data, error } = await db.from("announcement_ticker_settings").select("*").eq("id", true).maybeSingle();
  if (error) throw new Error("unavailable");
  if (!data) return DEFAULT_TICKER_SETTINGS;
  const d = DEFAULT_TICKER_SETTINGS;
  return {
    enabled: data.enabled,
    backgroundColor: data.background_color,
    textColor: data.text_color,
    speed: pick(data.speed, ["slow", "normal", "fast"] as const, d.speed),
    height: pick(data.height, ["compact", "regular"] as const, d.height),
    icon: data.icon,
    spacing: pick(data.spacing, ["narrow", "normal", "wide"] as const, d.spacing),
    allowDismiss: data.allow_dismiss,
    showPublic: data.show_public,
    showCabinet: data.show_cabinet,
    showResults: data.show_results,
    fallbackLanguage: pick(data.fallback_language, TICKER_LANGS as readonly Lang[], d.fallbackLanguage),
  };
}

/** Rows that are published now or will be: the ones a settings change can affect. */
async function liveRows(now: string): Promise<Row[]> {
  const db = await service();
  const { data, error } = await db.from("announcement_ticker_messages").select(COLUMNS)
    .neq("publication", "none").or(`ends_at.is.null,ends_at.gt."${now}"`)
    .order("starts_at", { ascending: true, nullsFirst: true }).limit(200);
  if (error) throw new Error("unavailable");
  return (data ?? []) as Row[];
}

export async function saveTickerSettings(actor: string, next: TickerSettings): Promise<TickerSettings> {
  if (tickerContrast(next.backgroundColor, next.textColor) < TICKER_MIN_CONTRAST) throw new Error("low_contrast");
  const before = await readTickerSettings();
  if (before.fallbackLanguage !== next.fallbackLanguage) {
    // Changing the fallback language must not blank a message that is on air or scheduled.
    const rows = await liveRows(new Date().toISOString());
    if (rows.some((r) => !tickerPublishable(visibleOf(messageOf(r)).texts, next.fallbackLanguage))) throw new Error("fallback_missing");
  }
  const icon = cleanTickerText(next.icon).slice(0, 16);
  const db = await service();
  const { error } = await db.from("announcement_ticker_settings").upsert({
    id: true,
    enabled: next.enabled,
    background_color: next.backgroundColor,
    text_color: next.textColor,
    speed: next.speed,
    height: next.height,
    icon,
    spacing: next.spacing,
    allow_dismiss: next.allowDismiss,
    show_public: next.showPublic,
    show_cabinet: next.showCabinet,
    show_results: next.showResults,
    fallback_language: next.fallbackLanguage,
    updated_by: actor,
  });
  if (error) throw new Error("unavailable");
  const saved = { ...next, icon };
  if (before.enabled !== saved.enabled) await audit(actor, saved.enabled ? "enabled" : "disabled", null, { enabled: before.enabled }, { enabled: saved.enabled, result: "ok" });
  const { enabled: _was, ...oldRest } = before;
  const { enabled: _is, ...newRest } = saved;
  if (JSON.stringify(oldRest) !== JSON.stringify(newRest)) await audit(actor, "settings_changed", null, oldRest, { ...newRest, result: "ok" });
  return saved;
}

// ---- Public read ------------------------------------------------------------

/**
 * What visitors see right now, decided from the stored publication rules at
 * the moment of the request. Drafts, future and finished messages, titles,
 * categories and staff data never leave the server. Null = nothing to show.
 */
export async function activeTicker(): Promise<TickerPublic | null> {
  const settings = await readTickerSettings();
  if (!settings.enabled) return null;
  const nowMs = Date.now();
  const rows = await liveRows(new Date(nowMs).toISOString());
  // Only the published version leaves the server: an edit that waits for
  // publication and a translation of an earlier wording are never sent.
  const messages = rows.map(messageOf)
    .filter((m) => tickerStateOf(m, nowMs) === "published")
    .map((m) => ({ id: m.id, ...visibleOf(m) }))
    .filter((m) => tickerPublishable(m.texts, settings.fallbackLanguage))
    .slice(0, TICKER_LIVE_LIMIT)
    .map((m) => ({ id: m.id, texts: m.texts, link: m.link && !tickerLinkProblem(m.link) ? m.link : null }));
  if (messages.length === 0) return null;
  const { enabled: _enabled, ...display } = settings;
  return { settings: display, messages };
}

// ---- Library ----------------------------------------------------------------

export type TickerListQuery = { search: string; category: string | null; state: TickerState | null; page: number };

export async function listTickerMessages(q: TickerListQuery): Promise<{ rows: TickerMessage[]; total: number }> {
  const db = await service();
  const now = new Date().toISOString();
  let query = db.from("announcement_ticker_messages").select(COLUMNS, { count: "exact" });
  const search = q.search.trim().toLowerCase();
  if (search) query = query.ilike("search_text", `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
  if (q.category) query = query.eq("category", q.category);
  if (q.state === "draft") query = query.eq("publication", "none").eq("was_published", false);
  if (q.state === "unpublished") query = query.eq("publication", "none").eq("was_published", true);
  if (q.state === "scheduled") query = query.eq("publication", "scheduled").gt("starts_at", now);
  if (q.state === "finished") query = query.eq("publication", "scheduled").lte("ends_at", now);
  if (q.state === "published") {
    query = query.or(`publication.eq.manual,and(publication.eq.scheduled,starts_at.lte."${now}",or(ends_at.is.null,ends_at.gt."${now}"))`);
  }
  const from = q.page * TICKER_PAGE_SIZE;
  const { data, error, count } = await query.order("updated_at", { ascending: false }).order("id").range(from, from + TICKER_PAGE_SIZE - 1);
  if (error) throw new Error("unavailable");
  return { rows: ((data ?? []) as Row[]).map(messageOf), total: count ?? 0 };
}

async function loadMessage(id: string): Promise<TickerMessage> {
  const db = await service();
  const { data, error } = await db.from("announcement_ticker_messages").select(COLUMNS).eq("id", id).maybeSingle();
  if (error) throw new Error("unavailable");
  if (!data) throw new Error("not_found");
  return messageOf(data as Row);
}

export type TickerContent = {
  title: string; category: string; texts: TickerTexts; linkPath: string | null;
  /** Translations the administrator explicitly keeps for the changed Russian text. */
  kept?: Lang[];
};

function cleanContent(input: TickerContent): TickerContent {
  const title = cleanTickerText(input.title).slice(0, 120);
  if (!title) throw new Error("invalid");
  const texts: TickerTexts = {};
  for (const lang of TICKER_LANGS) {
    const text = cleanTickerText(input.texts[lang] ?? "");
    if (text) texts[lang] = text;
  }
  const linkPath = (input.linkPath ?? "").trim() || null;
  if (linkPath && tickerLinkProblem(linkPath)) throw new Error("bad_link");
  return { title, category: input.category, texts, linkPath };
}

const snapshot = (m: TickerMessage) => ({
  title: m.title, category: m.category, texts: m.texts, link: m.linkPath,
  publication: m.publication, starts_at: m.startsAt, ends_at: m.endsAt, timezone: m.timezone,
  published_texts: m.publishedTexts, published_link: m.publishedLink,
});

/** Target languages whose text differs between two versions of a message. */
const changedTargets = (a: TickerTexts, b: TickerTexts): Lang[] =>
  TICKER_TARGET_LANGS.filter((lang) => (a[lang] ?? "") !== (b[lang] ?? ""));

/**
 * Creates a draft or edits a saved message. Publication is never changed
 * here: a message that is on air keeps showing its published version until
 * the edit is published explicitly.
 */
export async function saveTickerMessage(actor: string, id: string | null, input: TickerContent): Promise<TickerMessage> {
  const content = cleanContent(input);
  const kept = input.kept ?? [];
  const db = await service();
  const base = { title: content.title, category: content.category, texts: content.texts as never, link_path: content.linkPath, updated_by: actor };
  if (!id) {
    const meta = nextTickerTranslation(null, content.texts, kept);
    const { data, error } = await db.from("announcement_ticker_messages").insert({ ...base, translation_meta: meta as never, created_by: actor }).select(COLUMNS).single();
    if (error || !data) throw new Error("unavailable");
    const created = messageOf(data as Row);
    await audit(actor, "message_created", created.id, null, { ...snapshot(created), result: "ok" });
    return created;
  }
  const before = await loadMessage(id);
  const state = tickerStateOf(before, Date.now());
  const live = state === "published" || state === "scheduled";
  const meta = nextTickerTranslation(before, content.texts, kept);
  // A message published before snapshots existed shows its stored texts; the
  // first edit freezes them as the published version, so visitors keep the
  // approved wording until the edit is published.
  const freeze = live && !before.publishedTexts
    ? { published_texts: before.texts as never, published_link_path: before.linkPath }
    : {};
  const { data, error } = await db.from("announcement_ticker_messages")
    .update({ ...base, translation_meta: meta as never, ...freeze }).eq("id", id).select(COLUMNS).maybeSingle();
  if (error) throw new Error("unavailable");
  if (!data) throw new Error("not_found");
  const saved = messageOf(data as Row);
  await audit(actor, "message_edited", id, snapshot(before), { ...snapshot(saved), result: "ok" });
  const corrected = changedTargets(before.texts, saved.texts);
  if (corrected.length > 0 || kept.length > 0) {
    await audit(actor, "translation_corrected", id,
      Object.fromEntries(corrected.map((lang) => [lang, before.texts[lang] ?? null])),
      { corrected: Object.fromEntries(corrected.map((lang) => [lang, saved.texts[lang] ?? null])), kept, result: "ok" });
  }
  return saved;
}

// ---- Translation ------------------------------------------------------------

export type TickerTranslationResult = {
  message: TickerMessage;
  /** Languages written by this request. */
  done: Lang[];
  failed: { lang: Lang; code: string }[];
  /** Saved translations whose numbers or emoji differ from the Russian text: to be read by a person. */
  doubtful: Lang[];
};

/**
 * Translates the saved Russian text into the other languages with the
 * translation engine the administrators already configured for catalog texts
 * (same engine order, same limits). It runs only from an administrator's
 * save or explicit request, never while a visitor loads a page, and never
 * publishes anything. The result is written only if the texts did not
 * change while the engine worked, so a late answer cannot overwrite an edit.
 */
export async function translateTickerMessage(
  actor: string, id: string, request: { langs: Lang[] | null; replace: boolean },
): Promise<TickerTranslationResult> {
  const before = await loadMessage(id);
  const source = cleanTickerText(before.texts[TICKER_SOURCE_LANG] ?? "");
  if (!source) throw new Error("no_source");
  const targets = tickerTranslationTargets(before.texts, before.translation, request.langs, request.replace);
  if (targets.length === 0) return { message: before, done: [], failed: [], doubtful: [] };
  const mark = tickerSourceMark(source);
  const db = await service();
  const stale = new Date(Date.now() - TRANSLATION_LEASE_MS).toISOString();
  // One request per message at a time: a second click or a second administrator does not pay twice.
  const { data: claimed, error: claimError } = await db.from("announcement_ticker_messages")
    .update({ translation_started_at: new Date().toISOString() })
    .eq("id", id).eq("content_revision", before.revision)
    .or(`translation_started_at.is.null,translation_started_at.lt."${stale}"`)
    .select("id").maybeSingle();
  if (claimError) throw new Error("unavailable");
  if (!claimed) {
    const now = await loadMessage(id);
    throw new Error(now.revision !== before.revision ? "translation_stale" : "translation_busy");
  }
  const release = async () => {
    await db.from("announcement_ticker_messages").update({ translation_started_at: null }).eq("id", id);
  };

  const texts: TickerTexts = { ...before.texts };
  const langs = { ...before.translation.langs };
  const done: Lang[] = [];
  const doubtful: Lang[] = [];
  const failed: { lang: Lang; code: string }[] = [];
  try {
    const { translateCatalogTexts } = await import("@/lib/translation/catalog-engine.server");
    const { TranslationError } = await import("@/lib/translation/deepl.server");
    await Promise.all(targets.map(async (lang) => {
      try {
        const [answer] = await translateCatalogTexts([source], TICKER_SOURCE_LANG, lang);
        const raw = (answer ?? "").trim();
        if (!cleanTickerText(raw)) throw new TranslationError("unknown", "empty");
        if (raw.length > TICKER_TEXT_MAX) {
          failed.push({ lang, code: "too_long" });
          return;
        }
        texts[lang] = cleanTickerText(raw);
        langs[lang] = { source: mark, origin: "auto" };
        done.push(lang);
        if (tickerFidelityDoubt(source, raw)) doubtful.push(lang);
      } catch (err) {
        // The provider's own wording stays in the server log; the page gets a reason code.
        console.error(`Announcement ticker translation into ${lang} failed:`, err);
        failed.push({ lang, code: err instanceof TranslationError ? err.code : "unknown" });
      }
    }));
  } catch (err) {
    await release();
    throw err;
  }

  const failure = failed.length > 0 ? { source: mark, langs: failed.map((f) => f.lang), code: failed[0]?.code ?? "unknown" } : null;
  const meta: TickerTranslationMeta = { langs, failure };
  // New translations of a message on air wait for an explicit publication like any other edit.
  const state = tickerStateOf(before, Date.now());
  const freeze = (state === "published" || state === "scheduled") && !before.publishedTexts
    ? { published_texts: before.texts as never, published_link_path: before.linkPath }
    : {};
  const { data, error } = await db.from("announcement_ticker_messages")
    .update({ texts: texts as never, translation_meta: meta as never, translation_started_at: null, updated_by: actor, ...freeze })
    .eq("id", id).eq("content_revision", before.revision).select(COLUMNS).maybeSingle();
  if (error || !data) {
    await release();
    await audit(actor, "translation_failed", id, null, { source_mark: mark, langs: targets, reason: error ? "not_saved" : "text_changed_meanwhile", result: "failed" });
    throw new Error(error ? "unavailable" : "translation_stale");
  }
  const saved = messageOf(data as Row);
  const replaced = done.filter((lang) => (before.texts[lang] ?? "").trim().length > 0);
  if (done.length > 0) {
    await audit(actor, "translations_prepared", id, null, {
      source_mark: mark, revision: before.revision, langs: done, texts: Object.fromEntries(done.map((lang) => [lang, saved.texts[lang] ?? null])),
      to_review: doubtful, result: "ok",
    });
  }
  if (replaced.length > 0) {
    await audit(actor, "translation_replaced", id,
      Object.fromEntries(replaced.map((lang) => [lang, { text: before.texts[lang] ?? null, origin: before.translation.langs[lang]?.origin ?? "manual" }])),
      { source_mark: mark, langs: replaced, requested_replace: request.replace, result: "ok" });
  }
  if (failed.length > 0) await audit(actor, "translation_failed", id, null, { source_mark: mark, failed, result: "failed" });
  return { message: saved, done, failed, doubtful };
}

export type TickerPublicationChange =
  | { mode: "publish" }
  | { mode: "unpublish" }
  /** Replaces the version visitors see with the saved one, keeping the publication rule and dates. */
  | { mode: "apply_changes" }
  | { mode: "schedule"; startLocal: string; endLocal: string | null; timezone: string };

/**
 * Publishes now, removes from publication, stores a display period, or
 * publishes an edit of a message that is on air. The library entry is kept
 * in every case; the ticker follows the stored rule at the next page load
 * without any scheduler. What visitors read is the snapshot taken here, so
 * saving or translating alone never changes a published message, and a
 * translation of an earlier Russian wording is never part of a snapshot.
 */
export async function setTickerPublication(actor: string, id: string, change: TickerPublicationChange): Promise<TickerMessage> {
  const before = await loadMessage(id);
  const nowMs = Date.now();
  const previousState = tickerStateOf(before, nowMs);
  const shown = before.wasPublished || previousState === "published" || previousState === "finished";
  const live = previousState === "published" || previousState === "scheduled";
  type Rule = { publication: TickerPublication; starts_at: string | null; ends_at: string | null; schedule_timezone: string | null; was_published: boolean };
  let next: Partial<Rule> & { published_texts?: never | null; published_link_path?: string | null };
  let action: string;
  if (change.mode === "unpublish") {
    next = { publication: "none", starts_at: null, ends_at: null, schedule_timezone: before.timezone, was_published: shown, published_texts: null, published_link_path: null };
    action = previousState === "scheduled" ? "schedule_cancelled" : "message_unpublished";
  } else {
    const { fallbackLanguage } = await readTickerSettings();
    const current = tickerCurrentTexts(before.texts, before.translation);
    // A changed display period of a message on air keeps the version visitors already see.
    const keepVisible = change.mode === "schedule" && live;
    if (change.mode === "apply_changes" && !live) throw new Error("invalid");
    if (keepVisible) {
      if (!tickerPublishable(visibleOf(before).texts, fallbackLanguage)) throw new Error("empty_text");
    } else if (!tickerPublishable(current, fallbackLanguage)) {
      throw new Error(tickerPublishable(before.texts, fallbackLanguage) ? "translation_outdated" : "empty_text");
    }
    const fresh = keepVisible ? {} : { published_texts: current as never, published_link_path: before.linkPath };
    if (change.mode === "apply_changes") {
      next = fresh;
      action = "changes_published";
    } else if (change.mode === "publish") {
      next = { publication: "manual", starts_at: null, ends_at: null, schedule_timezone: before.timezone, was_published: true, ...fresh };
      action = "message_published";
    } else {
      if (!isTickerTimezone(change.timezone)) throw new Error("bad_timezone");
      const start = zonedLocalToIso(change.startLocal, change.timezone);
      const end = change.endLocal ? zonedLocalToIso(change.endLocal, change.timezone) : null;
      if (!start || (change.endLocal && !end)) throw new Error("bad_schedule");
      if (end && (Date.parse(end) <= Date.parse(start) || Date.parse(end) <= nowMs)) throw new Error("bad_schedule");
      next = { publication: "scheduled", starts_at: start, ends_at: end, schedule_timezone: change.timezone, was_published: shown, ...fresh };
      action = before.publication === "scheduled" ? "schedule_changed" : "message_scheduled";
    }
  }
  const db = await service();
  const { data, error } = await db.from("announcement_ticker_messages").update({ ...next, updated_by: actor }).eq("id", id).select(COLUMNS).maybeSingle();
  if (error) throw new Error("unavailable");
  if (!data) throw new Error("not_found");
  const saved = messageOf(data as Row);
  await audit(actor, action, id, snapshot(before), { ...snapshot(saved), result: "ok" });
  return saved;
}

/** A new unpublished draft with the same content, for a variation. */
export async function duplicateTickerMessage(actor: string, id: string): Promise<TickerMessage> {
  const source = await loadMessage(id);
  const db = await service();
  const { data, error } = await db.from("announcement_ticker_messages").insert({
    title: `${source.title.slice(0, 114)} (2)`, category: source.category, texts: source.texts as never,
    translation_meta: { langs: source.translation.langs, failure: null } as never, link_path: source.linkPath, created_by: actor, updated_by: actor,
  }).select(COLUMNS).single();
  if (error || !data) throw new Error("unavailable");
  const copy = messageOf(data as Row);
  await audit(actor, "message_duplicated", copy.id, { source: id }, { ...snapshot(copy), result: "ok" });
  return copy;
}

/** Removes a message from the library for good. Only this deliberate action deletes one. */
export async function deleteTickerMessage(actor: string, id: string): Promise<void> {
  const before = await loadMessage(id);
  const db = await service();
  const { error } = await db.from("announcement_ticker_messages").delete().eq("id", id);
  if (error) throw new Error("unavailable");
  await audit(actor, "message_deleted", id, snapshot(before), { result: "ok" });
}
