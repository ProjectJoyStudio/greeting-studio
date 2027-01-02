// Website Design Studio ("Оформление сайта"): client-safe shapes and the rules
// shared by the public layer, the admin studio and the server.
import { isTickerTimezone, isoToZonedLocal, tickerLocationOf, zonedLocalToIso } from "@/lib/announcement-ticker/model";
import type { ModelCapabilities } from "./capabilities";

/** The single staff permission that opens the whole studio. */
export const SITE_DESIGN_PERMISSION = "manage_site_design" as const;
/** The generator function whose saved routing serves the studio's pictures. */
export const SITE_DESIGN_FUNCTION = "site_design.image" as const;

export interface SiteDesignRights { allowed: boolean; superAdmin: boolean }
export const NO_SITE_DESIGN_RIGHTS: SiteDesignRights = { allowed: false, superAdmin: false };

export const THEME_CATEGORIES = ["standard", "christmas", "spring", "summer", "autumn", "custom"] as const;
export type ThemeCategory = (typeof THEME_CATEGORIES)[number];
export const LAYER_ANIMATIONS = ["none", "float", "sway", "twinkle"] as const;
export type LayerAnimation = (typeof LAYER_ANIMATIONS)[number];
export const THEME_NAME_MAX = 120;
export const THEME_MAX_LAYERS = 40;
export const DECORATION_MAX_BYTES = 8 * 1024 * 1024;
export const BACKGROUND_MAX_BYTES = 12 * 1024 * 1024;
export const DECORATION_TAGS_MAX = 12;
export const GENERATION_PROMPT_MAX = 900;

/** One decoration placed in ONE theme. Moving or resizing it never touches the library original. */
export interface ThemeLayer {
  id: string;
  /** The exact library version this layer shows. */
  decorationId: string;
  /** Centre, in percent of the screen width / height. */
  x: number;
  y: number;
  /** Width in percent of the screen width; the height follows the picture. */
  size: number;
  rotation: number;
  opacity: number;
  flip: boolean;
  animation: LayerAnimation;
  desktop: boolean;
  mobile: boolean;
  /** Size multiplier on phones, where the screen is narrow. */
  mobileScale: number;
}

export interface ThemeDesign {
  backgroundColor: string | null;
  backgroundAssetId: string | null;
  backgroundFit: "cover" | "tile";
  backgroundOpacity: number;
  backgroundBrightness: number;
  backgroundContrast: number;
  /** Light page-colour veil over eligible sections; 0 shows the background directly. */
  sectionOverlay: number;
  /** Colour of text explicitly marked as sitting directly on the themed section. */
  sectionText: "light" | "dark";
  backgroundDesktop: boolean;
  backgroundMobile: boolean;
  /** Bottom layer first. */
  layers: ThemeLayer[];
}

export const EMPTY_THEME_DESIGN: ThemeDesign = {
  backgroundColor: null, backgroundAssetId: null, backgroundFit: "cover", backgroundOpacity: 1,
  backgroundBrightness: 1, backgroundContrast: 1, sectionOverlay: 0, sectionText: "dark",
  backgroundDesktop: true, backgroundMobile: true, layers: [],
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);
const num = (value: unknown, fallback: number, min: number, max: number): number => {
  const n = typeof value === "number" ? value : Number.NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const flag = (value: unknown, fallback: boolean): boolean => (typeof value === "boolean" ? value : fallback);

export function clampThemeLayer(value: Partial<ThemeLayer> | null | undefined): ThemeLayer {
  const animation = LAYER_ANIMATIONS.find((a) => a === value?.animation) ?? "none";
  return {
    id: String(value?.id ?? "").slice(0, 40),
    decorationId: String(value?.decorationId ?? "").slice(0, 64),
    x: Math.round(num(value?.x, 50, -10, 110) * 100) / 100,
    y: Math.round(num(value?.y, 50, -10, 110) * 100) / 100,
    size: Math.round(num(value?.size, 12, 1, 100) * 100) / 100,
    rotation: Math.round(num(value?.rotation, 0, -360, 360)),
    opacity: Math.round(num(value?.opacity, 1, 0.05, 1) * 100) / 100,
    flip: flag(value?.flip, false),
    animation,
    desktop: flag(value?.desktop, true),
    mobile: flag(value?.mobile, true),
    mobileScale: Math.round(num(value?.mobileScale, 1.6, 0.3, 4) * 100) / 100,
  };
}

/** Reads a stored or submitted design, dropping anything unusable. */
export function readThemeDesign(value: unknown): ThemeDesign {
  const v = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const color = typeof v["backgroundColor"] === "string" && /^#[0-9a-f]{6}$/i.test(v["backgroundColor"]) ? v["backgroundColor"].toLowerCase() : null;
  const layers = (Array.isArray(v["layers"]) ? v["layers"] : [])
    .slice(0, THEME_MAX_LAYERS)
    .map((raw) => clampThemeLayer(raw as Partial<ThemeLayer>))
    .filter((layer) => layer.id && isUuid(layer.decorationId));
  return {
    backgroundColor: color,
    backgroundAssetId: isUuid(v["backgroundAssetId"]) ? v["backgroundAssetId"] : null,
    backgroundFit: v["backgroundFit"] === "tile" ? "tile" : "cover",
    backgroundOpacity: Math.round(num(v["backgroundOpacity"], 1, 0.05, 1) * 100) / 100,
    backgroundBrightness: Math.round(num(v["backgroundBrightness"], 1, 0.3, 1.7) * 100) / 100,
    backgroundContrast: Math.round(num(v["backgroundContrast"], 1, 0.3, 1.7) * 100) / 100,
    sectionOverlay: Math.round(num(v["sectionOverlay"], 0, 0, 1) * 100) / 100,
    sectionText: v["sectionText"] === "light" ? "light" : "dark",
    backgroundDesktop: flag(v["backgroundDesktop"], true),
    backgroundMobile: flag(v["backgroundMobile"], true),
    layers,
  };
}

export const sameDesign = (a: ThemeDesign, b: ThemeDesign): boolean => JSON.stringify(readThemeDesign(a)) === JSON.stringify(readThemeDesign(b));

// ---- Schedule ---------------------------------------------------------------

export interface ThemeSchedule {
  enabled: boolean;
  startsAt: string | null;
  endsAt: string | null;
  timezone: string | null;
  recurrence: "none" | "yearly";
  /** Higher wins when two scheduled themes overlap. */
  priority: number;
}
export const NO_SCHEDULE: ThemeSchedule = { enabled: false, startsAt: null, endsAt: null, timezone: null, recurrence: "none", priority: 0 };

function shiftYears(iso: string, zone: string, years: number): number | null {
  if (!years) return Date.parse(iso);
  const local = isoToZonedLocal(iso, zone);
  if (!local) return null;
  const shifted = zonedLocalToIso(`${String(Number(local.slice(0, 4)) + years).padStart(4, "0")}${local.slice(4)}`, zone);
  return shifted ? Date.parse(shifted) : null;
}

/** The period of the schedule that contains `nowMs`, or null when the theme is not due. */
export function scheduleWindowAt(schedule: ThemeSchedule, nowMs: number): { start: number; end: number | null } | null {
  if (!schedule.enabled || !schedule.startsAt || !schedule.timezone || !isTickerTimezone(schedule.timezone)) return null;
  const start = Date.parse(schedule.startsAt);
  const end = schedule.endsAt ? Date.parse(schedule.endsAt) : null;
  if (!Number.isFinite(start) || (end !== null && (!Number.isFinite(end) || end <= start))) return null;
  if (schedule.recurrence !== "yearly") return nowMs >= start && (end === null || nowMs < end) ? { start, end } : null;
  if (end === null || !schedule.endsAt) return null;
  const passed = new Date(nowMs).getUTCFullYear() - new Date(start).getUTCFullYear();
  for (const years of [passed - 1, passed, passed + 1]) {
    if (years < 0) continue;
    const s = shiftYears(schedule.startsAt, schedule.timezone, years);
    const e = shiftYears(schedule.endsAt, schedule.timezone, years);
    if (s !== null && e !== null && nowMs >= s && nowMs < e) return { start: s, end: e };
  }
  return null;
}

export interface LiveCandidate { id: string; hasPublished: boolean; schedule: ThemeSchedule }

/**
 * Which theme visitors see at `nowMs`. A due scheduled theme wins over the
 * manually published one; among several due themes the higher priority wins,
 * then the one whose period started last, then the id — always the same answer.
 * Null = the standard Project Joy appearance.
 */
export function liveThemeOf(themes: LiveCandidate[], manualId: string | null, nowMs: number): { id: string; via: "schedule" | "manual" } | null {
  const due = themes
    .filter((t) => t.hasPublished)
    .map((t) => ({ t, window: scheduleWindowAt(t.schedule, nowMs) }))
    .filter((entry): entry is { t: LiveCandidate; window: { start: number; end: number | null } } => entry.window !== null)
    .sort((a, b) => b.t.schedule.priority - a.t.schedule.priority || b.window.start - a.window.start || a.t.id.localeCompare(b.t.id));
  const first = due[0];
  if (first) return { id: first.t.id, via: "schedule" };
  const manual = manualId ? themes.find((t) => t.id === manualId && t.hasPublished) : undefined;
  return manual ? { id: manual.id, via: "manual" } : null;
}

/** Null = valid. */
export function scheduleProblem(schedule: ThemeSchedule): "schedule_invalid" | "timezone_invalid" | null {
  if (!schedule.enabled && !schedule.startsAt && !schedule.endsAt) return null;
  if (!schedule.timezone || !isTickerTimezone(schedule.timezone)) return "timezone_invalid";
  const start = schedule.startsAt ? Date.parse(schedule.startsAt) : Number.NaN;
  const end = schedule.endsAt ? Date.parse(schedule.endsAt) : null;
  if (!Number.isFinite(start)) return "schedule_invalid";
  if (end !== null && (!Number.isFinite(end) || end <= start)) return "schedule_invalid";
  if (schedule.recurrence === "yearly" && (end === null || end - start > 300 * 86_400_000)) return "schedule_invalid";
  return null;
}

// ---- Where the design may appear --------------------------------------------

export type SiteDesignLocation = "home" | "info" | "cabinet";

/** Pages that may show the design; editors, payment, viewers and admin pages never do. */
export function siteDesignLocationOf(pathname: string): SiteDesignLocation | null {
  const place = tickerLocationOf(pathname);
  if (place === "public") return pathname.replace(/\/+$/, "") === "" ? "home" : "info";
  return place === "cabinet" ? "cabinet" : null;
}

// ---- Shapes -----------------------------------------------------------------

export interface SiteDesignSettings {
  enabled: boolean;
  manualThemeId: string | null;
  showHome: boolean;
  showInfo: boolean;
  showCabinet: boolean;
  animations: boolean;
}
export const DEFAULT_SITE_DESIGN_SETTINGS: SiteDesignSettings = {
  enabled: false, manualThemeId: null, showHome: true, showInfo: true, showCabinet: true, animations: true,
};

export interface SiteTheme {
  id: string;
  name: string;
  category: ThemeCategory;
  draft: ThemeDesign;
  /** The frozen version visitors may see; null = never published. */
  published: ThemeDesign | null;
  publishedAt: string | null;
  pendingChanges: boolean;
  schedule: ThemeSchedule;
  updatedAt: string;
}

export type BackupState = "verified" | "pending" | "failed" | "none" | "legacy";
export interface StorageState { primary: "present" | "failed" | "unknown" | "legacy"; backup: BackupState }

export const DECORATION_ORIGINS = ["upload", "ai", "edit"] as const;
export type DecorationOrigin = (typeof DECORATION_ORIGINS)[number];

/** One active decoration of the shared library, as the studio sees it. */
export interface LibraryDecoration {
  id: string;
  lineageId: string;
  version: number;
  name: string;
  category: string;
  tags: string[];
  fileType: "svg" | "png" | "webp";
  /** Customers can change this decoration's colour in the Memory Book (vector originals only). */
  recolorable: boolean;
  enabled: boolean;
  origin: DecorationOrigin;
  width: number | null;
  height: number | null;
  bytes: number | null;
  hasAlpha: boolean | null;
  url: string | null;
  storage: StorageState;
  createdAt: string;
}

export interface DesignAsset {
  id: string;
  kind: "background" | "generated";
  status: "pending" | "ready" | "saved" | "discarded";
  name: string;
  mimeType: string;
  width: number | null;
  height: number | null;
  bytes: number | null;
  hasAlpha: boolean | null;
  origin: "upload" | "ai";
  url: string | null;
  storage: StorageState;
  /** Backgrounds only: a permanent removal is running ("deleting") or one storage area is not yet proven empty ("partial"). */
  removal: "deleting" | "partial" | null;
  generation: {
    type: string; prompt: string; generator: string; aspect: string; setId: string | null;
    /** The file format that was asked for; null = the model's own format. The stored file's real format is `mimeType`. */
    format: string | null;
    resolution: string | null;
    /** The studio task of the request; null for results made before tasks existed. */
    task: string | null;
    /** How transparency was asked for: none, native (from the model) or local (plain background removed in the editor). */
    transparency: "none" | "native" | "local" | null;
    /** Mandatory technical requirements the returned file does not meet (format, aspect, alpha). */
    problems: string[];
  } | null;
  costUsd: number | null;
  createdAt: string;
}

export const GENERATION_TYPES = ["background", "decoration", "frame", "ornament", "flowers", "snowflakes", "border"] as const;
export type GenerationType = (typeof GENERATION_TYPES)[number];
export const GENERATION_ASPECTS = ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3"] as const;
export type GenerationAspect = (typeof GENERATION_ASPECTS)[number];

export interface GeneratorChoice { key: string; label: string; costUsd: number | null }
/** One registered image model that can be assigned to website design. */
export interface GeneratorCandidate extends GeneratorChoice {
  provider: string;
  /** Its place in the central routing of website design; null = registered but not assigned. */
  assigned: "primary" | "reserve" | "backup" | null;
  /** A health restriction currently keeps this model (or its provider) from new jobs. */
  restricted: boolean;
  /** Switched on, not archived, not removed — only such a model can be selected. */
  inService: boolean;
  capabilities: ModelCapabilities;
}
export interface GeneratorInfo {
  /** Null = nothing is selected for website design in Generators. */
  primary: GeneratorChoice | null;
  reserves: GeneratorChoice[];
  backup: GeneratorChoice | null;
  /** Every registered compatible image model, as the central generator configuration lists it. */
  candidates: GeneratorCandidate[];
  /** Why no picture can be created now; null = a model in service is assigned. */
  unavailable: "not_selected" | "model_off" | null;
  /** The caller holds the central permission that changes a function's main and failure-reserve model. */
  canAssign: boolean;
}

/** What visitors receive: only the theme on air, with ready-to-use addresses. */
export interface SiteDesignPublic {
  showHome: boolean;
  showInfo: boolean;
  showCabinet: boolean;
  animations: boolean;
  design: ThemeDesign;
  backgroundUrl: string | null;
  /** decorationId → address. A layer without an address is not drawn. */
  urls: Record<string, string>;
}

export const SITE_DESIGN_ERRORS = [
  "forbidden", "unavailable", "not_found", "bad_request", "name_required", "schedule_invalid", "timezone_invalid",
  "assets_missing", "not_published", "theme_live", "bad_image", "too_large", "storage_unavailable", "storage_unverified",
  "conflict", "no_generator", "generator_busy", "generation_failed", "self_grant", "not_staff",
  "bad_svg", "recolor_protected", "generator_forbidden", "generator_not_in_service", "unsupported_request", "unverified_request",
  "background_removed", "confirmation_required", "plan_changed", "alternative_not_accepted", "result_mismatch", "transparency_missing",
  "clarification_needed",
] as const;
export type SiteDesignErrorCode = (typeof SITE_DESIGN_ERRORS)[number];
export const siteDesignErrorCode = (message: string): SiteDesignErrorCode =>
  SITE_DESIGN_ERRORS.find((code) => code === message) ?? "unavailable";

export const cleanTags = (value: unknown): string[] => [...new Set(
  (Array.isArray(value) ? value : []).map((t) => String(t).trim().toLowerCase().slice(0, 40)).filter(Boolean),
)].slice(0, DECORATION_TAGS_MAX);

// ---- Temporary studio files ---------------------------------------------------
// Nothing deletes studio files. These rules only say which files COULD be
// removed by a future, separately approved cleanup — and which never can.

/** Days a rejected or already copied file is kept before it may be listed for a future cleanup. */
export const TEMP_ASSET_GRACE_DAYS = 30;

export type AssetLifecycleClass =
  /** A generator result nobody has decided on yet. */
  | "awaiting_decision"
  /** A background offered in the studio's list. */
  | "listed"
  /** No longer listed, but a theme (draft, published or removed) or a library decoration still points at it. */
  | "referenced"
  /** Temporary and unreferenced, still inside the waiting period. */
  | "waiting"
  /** Temporary, unreferenced and past the waiting period. */
  | "candidate";

/**
 * Only a rejected generator result, a generator result whose picture was
 * already copied into the library or the backgrounds, or a background taken
 * out of the list can ever be temporary — and only while nothing refers to it.
 * Anything unrecognised is treated as protected.
 */
export function classifyDesignAsset(
  asset: { kind: string; status: string; settledAt: string; referenced: boolean }, nowMs: number,
): AssetLifecycleClass {
  if (asset.kind === "generated" && asset.status === "pending") return "awaiting_decision";
  const temporary = asset.status === "discarded" || (asset.kind === "generated" && asset.status === "saved");
  if (!temporary) return "listed";
  if (asset.referenced) return "referenced";
  const age = nowMs - Date.parse(asset.settledAt);
  return Number.isFinite(age) && age >= TEMP_ASSET_GRACE_DAYS * 86_400_000 ? "candidate" : "waiting";
}

export interface AssetLifecycleReport {
  /** Always false: no cleanup job, schedule or delete action exists for studio files. */
  cleanupEnabled: false;
  graceDays: number;
  temporary: { awaitingDecision: number; waiting: number; referenced: number; candidates: number; candidateBytes: number };
  /** Files no cleanup may ever touch. */
  protectedFiles: { backgrounds: number; decorationsActive: number; decorationVersions: number; decorationsRemoved: number };
  /** Files recorded in storage under the studio folders without a studio record; kept until someone reviews them. */
  unregistered: number;
  /** The first candidates, oldest first. */
  candidates: Array<{ id: string; name: string; kind: "background" | "generated"; status: string; bytes: number | null; settledAt: string; storage: StorageState }>;
  truncated: boolean;
}

// ---- Permanent removal of a background ------------------------------------------

/** What still points at a background. Any entry blocks its permanent removal. */
export interface BackgroundReference {
  kind: "theme" | "decoration" | "customer_file";
  id: string;
  name: string;
  /** theme: draft, published, scheduled, on_site, removed_draft, removed_published; otherwise where the reference was found. */
  detail: string;
}

export type BackgroundVerdict = "eligible" | "in_use" | "ownership_uncertain" | "in_progress" | "partial";

export interface BackgroundStatus {
  references: BackgroundReference[];
  verdict: BackgroundVerdict;
  /** The recorded removal, when one was ever started. */
  operation: { r2: string; b2: string; attempts: number; lastError: string | null; updatedAt: string } | null;
}

/**
 * True only for a file this studio wrote for exactly this background record:
 * the working area, the studio's own backgrounds folder and the record's own
 * id as the file name. Anything else is "ownership uncertain" and never deleted.
 */
export function backgroundOwned(asset: { id: string; kind: string; bucket: string; path: string; status: string }): boolean {
  if (asset.kind !== "background" || asset.bucket !== "r2" || !isUuid(asset.id)) return false;
  if (asset.status !== "ready" && asset.status !== "discarded") return false;
  return ["png", "webp", "jpg"].some((ext) => asset.path === `system/site-design/backgrounds/${asset.id}.${ext}`);
}

/** The one answer shown to the administrator. A started removal is reported before anything else. */
export function backgroundVerdict(input: { owned: boolean; references: number; removal: "deleting" | "partial" | null; leaseActive: boolean }): BackgroundVerdict {
  if (input.leaseActive) return "in_progress";
  if (input.removal === "partial") return "partial";
  if (!input.owned) return "ownership_uncertain";
  if (input.references > 0) return "in_use";
  // "deleting" without a live lease: a run stopped before it recorded a result; it may be repeated.
  return input.removal === "deleting" ? "partial" : "eligible";
}

export type BackgroundRemovalOutcome =
  | { result: "deleted" }
  | { result: "partial"; r2: string; b2: string; error: string | null }
  | { result: "not_started"; reason: string }
  | { result: "in_use"; references: BackgroundReference[] }
  | { result: "ownership_uncertain" }
  | { result: "busy" }
  | { result: "already_deleted" };

// ---- Realistic preview ------------------------------------------------------------
// The studio shows real site pages in a frame and hands them the draft through
// these two same-origin messages. Nothing is stored and nothing reaches visitors.
export const SITE_DESIGN_PREVIEW_READY = "pj-site-design-preview-ready";
export const SITE_DESIGN_PREVIEW_MESSAGE = "pj-site-design-preview";
export const PREVIEW_TARGETS = [
  { key: "home", path: "/" },
  { key: "info", path: "/about" },
  { key: "cabinet", path: "/dashboard" },
] as const;
export type PreviewTarget = (typeof PREVIEW_TARGETS)[number]["key"];

const previewUrl = (value: unknown): string | null => (typeof value === "string" && /^https?:\/\//.test(value) && value.length < 4000 ? value : null);

/** Reads a preview message, keeping only well-formed values. Null = not a usable preview. */
export function readSiteDesignPreview(value: unknown): SiteDesignPublic | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const urls: Record<string, string> = {};
  for (const [id, raw] of Object.entries((v["urls"] && typeof v["urls"] === "object" ? v["urls"] : {}) as Record<string, unknown>)) {
    const url = previewUrl(raw);
    if (isUuid(id) && url) urls[id] = url;
  }
  return {
    showHome: v["showHome"] === true, showInfo: v["showInfo"] === true, showCabinet: v["showCabinet"] === true,
    animations: v["animations"] === true, design: readThemeDesign(v["design"]), backgroundUrl: previewUrl(v["backgroundUrl"]), urls,
  };
}
