// Website themes: drafts, the frozen published version, schedules and what
// visitors see. Which theme is on air is always derived at request time from
// stored values (liveThemeOf); no job flips a status when a period starts or ends.
import { audit, service } from "./access.server";
import { signFiles, storedFilePresent } from "./files.server";
import {
  DEFAULT_SITE_DESIGN_SETTINGS, THEME_CATEGORIES, THEME_NAME_MAX, liveThemeOf, readThemeDesign, sameDesign, scheduleProblem,
  type SiteDesignPublic, type SiteDesignSettings, type SiteTheme, type ThemeCategory, type ThemeDesign, type ThemeSchedule,
} from "./model";

type FileRef = { bucket: string; path: string };
/** The frozen version: the design plus the exact files it was approved with. */
type Snapshot = { design: ThemeDesign; files: Record<string, FileRef>; background: FileRef | null };

type Row = {
  id: string; name: string; category: string; draft: unknown; published: unknown; published_at: string | null;
  schedule_enabled: boolean; starts_at: string | null; ends_at: string | null; schedule_timezone: string | null;
  recurrence: string; priority: number; updated_at: string;
};
const COLUMNS = "id, name, category, draft, published, published_at, schedule_enabled, starts_at, ends_at, schedule_timezone, recurrence, priority, updated_at";

function snapshotOf(value: unknown): Snapshot | null {
  if (!value || typeof value !== "object") return null;
  const v = value as { design?: unknown; files?: unknown; background?: unknown };
  const files: Record<string, FileRef> = {};
  for (const [id, ref] of Object.entries((v.files && typeof v.files === "object" ? v.files : {}) as Record<string, unknown>)) {
    const r = ref as { bucket?: unknown; path?: unknown } | null;
    if (r && typeof r.bucket === "string" && typeof r.path === "string") files[id] = { bucket: r.bucket, path: r.path };
  }
  const b = v.background as { bucket?: unknown; path?: unknown } | null | undefined;
  return {
    design: readThemeDesign(v.design),
    files,
    background: b && typeof b.bucket === "string" && typeof b.path === "string" ? { bucket: b.bucket, path: b.path } : null,
  };
}

const scheduleOf = (r: Row): ThemeSchedule => ({
  enabled: r.schedule_enabled, startsAt: r.starts_at, endsAt: r.ends_at, timezone: r.schedule_timezone,
  recurrence: r.recurrence === "yearly" ? "yearly" : "none", priority: r.priority,
});

function themeOf(r: Row): SiteTheme {
  const draft = readThemeDesign(r.draft);
  const published = snapshotOf(r.published);
  return {
    id: r.id, name: r.name,
    category: (THEME_CATEGORIES.find((c) => c === r.category) ?? "custom") as ThemeCategory,
    draft, published: published?.design ?? null, publishedAt: r.published_at,
    pendingChanges: published !== null && !sameDesign(draft, published.design),
    schedule: scheduleOf(r), updatedAt: r.updated_at,
  };
}

// ---- Settings ---------------------------------------------------------------

export async function readSiteDesignSettings(): Promise<SiteDesignSettings> {
  const db = await service();
  const { data, error } = await db.from("site_design_settings").select("*").eq("id", true).maybeSingle();
  if (error) throw new Error("unavailable");
  if (!data) return DEFAULT_SITE_DESIGN_SETTINGS;
  return {
    enabled: data.enabled === true, manualThemeId: data.manual_theme_id ?? null, showHome: data.show_home !== false,
    showInfo: data.show_info !== false, showCabinet: data.show_cabinet !== false, animations: data.animations !== false,
  };
}

export async function saveSiteDesignSettings(actor: string, next: Omit<SiteDesignSettings, "manualThemeId">): Promise<SiteDesignSettings> {
  const previous = await readSiteDesignSettings();
  const db = await service();
  const { error } = await db.from("site_design_settings").update({
    enabled: next.enabled, show_home: next.showHome, show_info: next.showInfo, show_cabinet: next.showCabinet,
    animations: next.animations, updated_by: actor,
  }).eq("id", true);
  if (error) throw new Error("unavailable");
  await audit(actor, "settings_changed", "site_design_settings", null, previous, { ...next, manualThemeId: previous.manualThemeId });
  return { ...next, manualThemeId: previous.manualThemeId };
}

// ---- Themes -----------------------------------------------------------------

async function rowOf(id: string): Promise<Row> {
  const db = await service();
  const { data, error } = await db.from("site_design_themes").select(COLUMNS).eq("id", id).is("deleted_at", null).maybeSingle();
  if (error) throw new Error("unavailable");
  if (!data) throw new Error("not_found");
  return data as Row;
}

export async function listThemes(): Promise<{ themes: SiteTheme[]; settings: SiteDesignSettings; live: { id: string; via: "schedule" | "manual" } | null }> {
  const db = await service();
  const { data, error } = await db.from("site_design_themes").select(COLUMNS).is("deleted_at", null).order("updated_at", { ascending: false });
  if (error) throw new Error("unavailable");
  const themes = ((data ?? []) as Row[]).map(themeOf);
  const settings = await readSiteDesignSettings();
  const live = liveThemeOf(themes.map((t) => ({ id: t.id, hasPublished: t.published !== null, schedule: t.schedule })), settings.manualThemeId, Date.now());
  return { themes, settings, live };
}

/** The database refuses a draft that starts using a background under permanent removal. */
const writeFailure = (error: { message?: string } | null | undefined): Error =>
  new Error(String(error?.message ?? "").includes("background_removed") ? "background_removed" : "unavailable");

const summary = (name: string, category: string, design: ThemeDesign) => ({
  name, category, layers: design.layers.length, background: design.backgroundAssetId, backgroundColor: design.backgroundColor,
});

/** Saves a draft only. Nothing visitors see changes here. */
export async function saveThemeDraft(actor: string, input: { id: string | null; name: string; category: string; design: unknown }): Promise<SiteTheme> {
  const name = input.name.trim().slice(0, THEME_NAME_MAX);
  if (!name) throw new Error("name_required");
  const category = THEME_CATEGORIES.find((c) => c === input.category) ?? "custom";
  const design = readThemeDesign(input.design);
  const db = await service();
  if (!input.id) {
    const { data, error } = await db.from("site_design_themes").insert({ name, category, draft: design, created_by: actor, updated_by: actor }).select(COLUMNS).single();
    if (error || !data) throw writeFailure(error);
    await audit(actor, "theme.created", "site_design_theme", data.id, null, summary(name, category, design));
    return themeOf(data as Row);
  }
  const before = await rowOf(input.id);
  const { data, error } = await db.from("site_design_themes").update({ name, category, draft: design, updated_by: actor })
    .eq("id", input.id).is("deleted_at", null).select(COLUMNS).single();
  if (error || !data) throw writeFailure(error);
  await audit(actor, "theme.edited", "site_design_theme", input.id, summary(before.name, before.category, readThemeDesign(before.draft)), summary(name, category, design));
  return themeOf(data as Row);
}

export async function duplicateTheme(actor: string, id: string): Promise<SiteTheme> {
  const source = await rowOf(id);
  const db = await service();
  const name = `${source.name.slice(0, THEME_NAME_MAX - 4)} (2)`;
  const { data, error } = await db.from("site_design_themes")
    .insert({ name, category: source.category, draft: readThemeDesign(source.draft), created_by: actor, updated_by: actor }).select(COLUMNS).single();
  if (error || !data) throw writeFailure(error);
  await audit(actor, "theme.duplicated", "site_design_theme", data.id, { from: id }, { name });
  return themeOf(data as Row);
}

/** A theme that is on air or scheduled is never removed; take it off first. */
export async function deleteTheme(actor: string, id: string): Promise<void> {
  const row = await rowOf(id);
  const settings = await readSiteDesignSettings();
  if (settings.manualThemeId === id || row.schedule_enabled) throw new Error("theme_live");
  const db = await service();
  const { error } = await db.from("site_design_themes").update({ deleted_at: new Date().toISOString(), updated_by: actor }).eq("id", id);
  if (error) throw new Error("unavailable");
  await audit(actor, "theme.removed", "site_design_theme", id, { name: row.name, category: row.category }, { removed: true });
}

/** Freezes the draft with the exact files it uses. Refused when any file is not really there. */
async function freeze(design: ThemeDesign): Promise<Snapshot> {
  const db = await service();
  const ids = [...new Set(design.layers.map((l) => l.decorationId))];
  const files: Record<string, FileRef> = {};
  if (ids.length) {
    const { data, error } = await db.from("memory_book_decorations").select("id, bucket, path").in("id", ids);
    if (error) throw new Error("unavailable");
    for (const r of (data ?? []) as Array<{ id: string; bucket: string; path: string }>) files[r.id] = { bucket: r.bucket, path: r.path };
    if (Object.keys(files).length !== ids.length) throw new Error("assets_missing");
  }
  let background: FileRef | null = null;
  if (design.backgroundAssetId) {
    const { data, error } = await db.from("site_design_assets").select("bucket, path")
      .eq("id", design.backgroundAssetId).eq("kind", "background").eq("status", "ready").is("removal_state", null).maybeSingle();
    if (error) throw new Error("unavailable");
    if (!data) throw new Error("assets_missing");
    background = { bucket: data.bucket, path: data.path };
  }
  const present = await Promise.all([...Object.values(files), ...(background ? [background] : [])].map((f) => storedFilePresent(f.bucket, f.path)));
  if (present.includes(false)) throw new Error("assets_missing");
  // AI content marking: design material a generator made must not go on air without its origin
  // record. A record that was lost is restored from the studio's own generation records; this
  // never stops or changes the publication.
  try {
    const marking = await import("@/lib/content-marking/products.server");
    await marking.confirmGeneratedOrigins([
      ...ids.map((id) => marking.contentKeys.decoration(id)),
      ...(design.backgroundAssetId ? [marking.contentKeys.siteAsset(design.backgroundAssetId)] : []),
    ]);
  } catch (error) {
    console.error("Website design: origin records could not be confirmed.", error instanceof Error ? error.message : "error");
  }
  return { design, files, background };
}

/**
 * "Опубликовать оформление": freezes the draft and makes this theme the one
 * shown outside scheduled periods. An incomplete theme is refused and the
 * previously published one stays.
 */
export async function publishTheme(actor: string, id: string): Promise<void> {
  const row = await rowOf(id);
  const snapshot = await freeze(readThemeDesign(row.draft));
  const previous = await readSiteDesignSettings();
  const db = await service();
  const now = new Date().toISOString();
  const saved = await db.from("site_design_themes").update({ published: snapshot, published_at: now, published_by: actor, updated_by: actor }).eq("id", id).is("deleted_at", null);
  if (saved.error) throw new Error("unavailable");
  const chosen = await db.from("site_design_settings").update({ manual_theme_id: id, updated_by: actor }).eq("id", true);
  if (chosen.error) throw new Error("unavailable");
  await audit(actor, "theme.published", "site_design_theme", id, { manualThemeId: previous.manualThemeId }, { manualThemeId: id, name: row.name, layers: snapshot.design.layers.length, displayEnabled: previous.enabled });
}

/** Puts the saved draft of an already published or scheduled theme on air without changing which theme is chosen. */
export async function applyThemeChanges(actor: string, id: string): Promise<void> {
  const row = await rowOf(id);
  if (!row.published) throw new Error("not_published");
  const snapshot = await freeze(readThemeDesign(row.draft));
  const db = await service();
  const { error } = await db.from("site_design_themes").update({ published: snapshot, published_at: new Date().toISOString(), published_by: actor, updated_by: actor }).eq("id", id).is("deleted_at", null);
  if (error) throw new Error("unavailable");
  await audit(actor, "theme.changes_published", "site_design_theme", id, null, { name: row.name, layers: snapshot.design.layers.length });
}

/** "Вернуть стандартное оформление": no manually published theme. Enabled schedules keep their own periods. */
export async function restoreStandard(actor: string): Promise<void> {
  const previous = await readSiteDesignSettings();
  const db = await service();
  const { error } = await db.from("site_design_settings").update({ manual_theme_id: null, updated_by: actor }).eq("id", true);
  if (error) throw new Error("unavailable");
  await audit(actor, "theme.standard_restored", "site_design_settings", null, { manualThemeId: previous.manualThemeId }, { manualThemeId: null });
}

/** Saves a schedule. Switching one on freezes the current draft when the theme has no published version yet. */
export async function saveThemeSchedule(actor: string, id: string, schedule: ThemeSchedule): Promise<void> {
  const row = await rowOf(id);
  const problem = scheduleProblem(schedule);
  if (problem) throw new Error(problem);
  if (schedule.enabled && (!schedule.startsAt || !schedule.timezone)) throw new Error("schedule_invalid");
  const patch: Record<string, unknown> = {
    schedule_enabled: schedule.enabled, starts_at: schedule.startsAt, ends_at: schedule.endsAt, schedule_timezone: schedule.timezone,
    recurrence: schedule.recurrence, priority: Math.min(100, Math.max(0, Math.round(schedule.priority))), updated_by: actor,
  };
  if (schedule.enabled && !row.published) {
    patch["published"] = await freeze(readThemeDesign(row.draft));
    patch["published_at"] = new Date().toISOString();
    patch["published_by"] = actor;
  }
  const db = await service();
  const { error } = await db.from("site_design_themes").update(patch).eq("id", id).is("deleted_at", null);
  if (error) throw new Error("unavailable");
  await audit(actor, "theme.schedule_changed", "site_design_theme", id, scheduleOf(row), { ...schedule, frozeDraft: Boolean(patch["published"]) });
}

// ---- Files of a design, for the studio's editor and preview -------------------

/** Addresses of everything a draft uses, including versions already retired from the library. */
export async function resolveDesignFiles(design: ThemeDesign): Promise<{ urls: Record<string, string>; backgroundUrl: string | null; missing: string[] }> {
  const db = await service();
  const ids = [...new Set(design.layers.map((l) => l.decorationId))];
  const urls: Record<string, string> = {};
  if (ids.length) {
    const { data, error } = await db.from("memory_book_decorations").select("id, bucket, path").in("id", ids);
    if (error) throw new Error("unavailable");
    const rows = (data ?? []) as Array<{ id: string; bucket: string; path: string }>;
    const signed = await signFiles(rows, 60 * 60 * 6);
    rows.forEach((r, i) => { const url = signed[i]; if (url) urls[r.id] = url; });
  }
  let backgroundUrl: string | null = null;
  if (design.backgroundAssetId) {
    const { data } = await db.from("site_design_assets").select("bucket, path").eq("id", design.backgroundAssetId).eq("kind", "background").eq("status", "ready").is("removal_state", null).maybeSingle();
    if (data) backgroundUrl = (await signFiles([{ bucket: data.bucket, path: data.path }], 60 * 60 * 6))[0] ?? null;
  }
  return { urls, backgroundUrl, missing: [...ids.filter((id) => !urls[id]), ...(design.backgroundAssetId && !backgroundUrl ? [design.backgroundAssetId] : [])] };
}

// ---- What visitors see --------------------------------------------------------

/** The theme on air with ready addresses, or null = the standard appearance. */
export async function activeSiteDesign(): Promise<SiteDesignPublic | null> {
  const settings = await readSiteDesignSettings();
  if (!settings.enabled) return null;
  const db = await service();
  const { data, error } = await db.from("site_design_themes").select(COLUMNS).is("deleted_at", null).not("published", "is", null);
  if (error) throw new Error("unavailable");
  const rows = (data ?? []) as Row[];
  const live = liveThemeOf(rows.map((r) => ({ id: r.id, hasPublished: true, schedule: scheduleOf(r) })), settings.manualThemeId, Date.now());
  const snapshot = live ? snapshotOf(rows.find((r) => r.id === live.id)?.published) : null;
  if (!snapshot) return null;
  const ids = Object.keys(snapshot.files);
  const signed = await signFiles([...ids.map((id) => snapshot.files[id]!), ...(snapshot.background ? [snapshot.background] : [])], 60 * 60 * 24);
  const urls: Record<string, string> = {};
  ids.forEach((id, i) => { const url = signed[i]; if (url) urls[id] = url; });
  return {
    showHome: settings.showHome, showInfo: settings.showInfo, showCabinet: settings.showCabinet, animations: settings.animations,
    design: snapshot.design, backgroundUrl: snapshot.background ? signed[ids.length] ?? null : null, urls,
  };
}

