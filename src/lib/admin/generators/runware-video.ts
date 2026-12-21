// ---------------------------------------------------------------------------
// Added Runware animation models for Live Cards (client-safe: no keys, no
// network calls).
//
// A Super Admin states what the model's documentation page says. The choices
// below are the only request parts the Runware animation adapter can send:
// the first frame in inputs.frameImages, positivePrompt, duration, either
// nothing / resolution / width+height for the picture size, MP4 output and one
// of the documented sound switches set to false. No other parameter name and
// no address can be entered; nothing is taken from the model's name.
// ---------------------------------------------------------------------------

import { ANIMATION_DURATIONS } from "@/lib/live-cards/duration-pricing";
import { LIVE_CARD_RATIOS, type LiveCardRatio } from "@/lib/live-cards/types";

export const RUNWARE_VIDEO_RESOLUTIONS = ["360p", "480p", "540p", "720p", "1080p"] as const;
export type RunwareVideoResolution = (typeof RUNWARE_VIDEO_RESOLUTIONS)[number];

export type RunwareVideoSize = "unset" | "picture" | "resolution" | "dimensions";
/** "settings" = settings.audio; "provider_*" = providerSettings.<section>.audio / .sound. */
export type RunwareVideoSound = "unset" | "silent" | "settings" | "provider_audio" | "provider_sound";

export interface Dimensions { width: number; height: number }

/** What the administrator states from the provider's documentation. */
export interface RunwareVideoConfig {
  /** Image to video: one starting picture and a description are enough. */
  firstFrame: boolean;
  /** The documentation lists MP4 as an output format. */
  mp4: boolean;
  /** Accepted lengths as a list, in seconds; null = a range is stated instead. */
  durations: number[] | null;
  durationMin: number | null;
  durationMax: number | null;
  size: RunwareVideoSize;
  resolution: RunwareVideoResolution | null;
  /** Exact sizes from the model's size table, per card shape. */
  dimensions: Partial<Record<LiveCardRatio, Dimensions>>;
  sound: RunwareVideoSound;
  /** Name of the provider's own section under providerSettings. */
  section: string;
}

/** v1 mapping of a Live Cards animation request onto one Runware video model. */
export interface RunwareVideoProfile {
  v: 1;
  kind: "runware_video";
  durations: { min: number; max: number } | { values: number[] };
  size:
    | { mode: "picture" }
    | { mode: "resolution"; value: RunwareVideoResolution }
    | { mode: "dimensions"; sizes: Record<string, Dimensions> };
  sound:
    | { mode: "silent" }
    | { mode: "settings" }
    | { mode: "provider"; section: string; field: "audio" | "sound" };
  format: "MP4";
}

export const EMPTY_RUNWARE_VIDEO_CONFIG: RunwareVideoConfig = {
  firstFrame: false, mp4: false, durations: null, durationMin: null, durationMax: null,
  size: "unset", resolution: null, dimensions: {}, sound: "unset", section: "",
};

export type RunwareVideoProblem =
  | "video_input" | "video_format" | "video_durations" | "video_duration_cover"
  | "video_size" | "video_dimensions" | "video_sound" | "video_section";

export type RunwareVideoResult =
  | { ok: true; profile: RunwareVideoProfile }
  | { ok: false; missing: RunwareVideoProblem };

const whole = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

/** A provider section is a plain identifier; it can never be a path or an address. */
const SECTION = /^[a-z][A-Za-z0-9]{1,29}$/;

function accepts(rule: RunwareVideoProfile["durations"], seconds: number): boolean {
  return "values" in rule ? rule.values.includes(seconds) : seconds >= rule.min && seconds <= rule.max;
}

/** Whether a stated size really has the card's shape (the provider's tables round to their grid). */
function hasShape(ratio: string, size: Dimensions): boolean {
  const [a, b] = ratio.split(":").map(Number);
  if (!a || !b) return false;
  const wanted = a / b;
  return Math.abs(size.width / size.height - wanted) / wanted <= 0.08;
}

/**
 * Turns the administrator's statements into a profile, or names the first
 * thing that keeps the model a draft. Every length and every card shape the
 * Live Cards section offers must be covered, so a paid request is never
 * altered to fit the model.
 */
export function runwareVideoProfile(raw: unknown, offered: number[] = ANIMATION_DURATIONS): RunwareVideoResult {
  const config = (raw && typeof raw === "object" ? raw : {}) as Partial<RunwareVideoConfig>;
  if (config.firstFrame !== true) return { ok: false, missing: "video_input" };
  if (config.mp4 !== true) return { ok: false, missing: "video_format" };

  let durations: RunwareVideoProfile["durations"];
  const min = config.durationMin ?? null;
  const max = config.durationMax ?? null;
  if (config.durations !== null && config.durations !== undefined) {
    if (!Array.isArray(config.durations) || !config.durations.length || config.durations.length > 60 || min !== null || max !== null) {
      return { ok: false, missing: "video_durations" };
    }
    if (!config.durations.every((value) => whole(value, 1, 600))) return { ok: false, missing: "video_durations" };
    durations = { values: [...new Set(config.durations)].sort((a, b) => a - b) };
  } else {
    if (!whole(min, 1, 600) || !whole(max, 1, 600) || max < min) return { ok: false, missing: "video_durations" };
    durations = { min, max };
  }
  if (!offered.every((seconds) => accepts(durations, seconds))) return { ok: false, missing: "video_duration_cover" };

  let size: RunwareVideoProfile["size"];
  if (config.size === "picture") size = { mode: "picture" };
  else if (config.size === "resolution") {
    const value = RUNWARE_VIDEO_RESOLUTIONS.find((item) => item === config.resolution);
    if (!value) return { ok: false, missing: "video_size" };
    size = { mode: "resolution", value };
  } else if (config.size === "dimensions") {
    const given = (config.dimensions && typeof config.dimensions === "object" ? config.dimensions : {}) as Record<string, Partial<Dimensions> | undefined>;
    const sizes: Record<string, Dimensions> = {};
    for (const ratio of LIVE_CARD_RATIOS) {
      const entry = given[ratio];
      if (!entry || !whole(entry.width, 128, 4096) || !whole(entry.height, 128, 4096)) return { ok: false, missing: "video_dimensions" };
      const stated = { width: entry.width, height: entry.height };
      if (!hasShape(ratio, stated)) return { ok: false, missing: "video_dimensions" };
      sizes[ratio] = stated;
    }
    size = { mode: "dimensions", sizes };
  } else return { ok: false, missing: "video_size" };

  let sound: RunwareVideoProfile["sound"];
  if (config.sound === "silent") sound = { mode: "silent" };
  else if (config.sound === "settings") sound = { mode: "settings" };
  else if (config.sound === "provider_audio" || config.sound === "provider_sound") {
    const section = typeof config.section === "string" ? config.section.trim() : "";
    if (!SECTION.test(section)) return { ok: false, missing: "video_section" };
    sound = { mode: "provider", section, field: config.sound === "provider_audio" ? "audio" : "sound" };
  } else return { ok: false, missing: "video_sound" };

  return { ok: true, profile: { v: 1, kind: "runware_video", durations, size, sound, format: "MP4" } };
}

/** The form values behind a stored profile, so editing starts from what was saved. */
export function runwareVideoConfigOf(profile: RunwareVideoProfile): RunwareVideoConfig {
  const range = "values" in profile.durations ? null : profile.durations;
  return {
    firstFrame: true, mp4: true,
    durations: "values" in profile.durations ? [...profile.durations.values] : null,
    durationMin: range?.min ?? null, durationMax: range?.max ?? null,
    size: profile.size.mode,
    resolution: profile.size.mode === "resolution" ? profile.size.value : null,
    dimensions: profile.size.mode === "dimensions" ? { ...profile.size.sizes } : {},
    sound: profile.sound.mode === "provider" ? (profile.sound.field === "audio" ? "provider_audio" : "provider_sound") : profile.sound.mode,
    section: profile.sound.mode === "provider" ? profile.sound.section : "",
  };
}

export interface RunwareVideoAsk {
  imageUrl: string;
  prompt: string;
  durationSeconds: number;
  aspectRatio: string;
}

export type RunwareVideoTask =
  | { ok: true; task: Record<string, unknown> }
  | { ok: false; code: "unsupported_duration" | "unsupported_shape" };

/**
 * The exact Runware task of one animation, built only from the stored profile.
 * The chosen length and the card's shape are sent as asked or not at all: a
 * request the model does not cover is refused before anything is sent.
 */
export function runwareVideoTask(air: string, profile: RunwareVideoProfile, ask: RunwareVideoAsk, taskUUID: string): RunwareVideoTask {
  if (!accepts(profile.durations, ask.durationSeconds)) return { ok: false, code: "unsupported_duration" };
  const task: Record<string, unknown> = {
    taskType: "videoInference",
    taskUUID,
    model: air,
    positivePrompt: ask.prompt,
    // The source picture is the first frame, so the model continues from it.
    inputs: { frameImages: [ask.imageUrl] },
    duration: ask.durationSeconds,
    numberResults: 1,
    outputType: "URL",
    outputFormat: "MP4",
    deliveryMethod: "async",
    includeCost: true,
  };
  if (profile.size.mode === "resolution") task["resolution"] = profile.size.value;
  if (profile.size.mode === "dimensions") {
    const size = profile.size.sizes[ask.aspectRatio];
    if (!size) return { ok: false, code: "unsupported_shape" };
    task["width"] = size.width;
    task["height"] = size.height;
  }
  // A living card is silent by design.
  if (profile.sound.mode === "settings") task["settings"] = { audio: false };
  if (profile.sound.mode === "provider") task["providerSettings"] = { [profile.sound.section]: { [profile.sound.field]: false } };
  return { ok: true, task };
}
