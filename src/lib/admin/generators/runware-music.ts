// ---------------------------------------------------------------------------
// Added Runware music models (client-safe: no keys, no network calls).
//
// Runware publishes no machine-readable description of a music model's
// inputs, so a Super Admin enters what the model's documentation page states.
// The choices below are the only request parts the Runware music adapter can
// send (the documented audioInference fields positivePrompt, duration,
// settings.instrumental, settings.lyrics, settings.lyricsOptimizer and MP3
// output). There is no free-form parameter name and no address to enter.
// ---------------------------------------------------------------------------

import { SONG_LANGUAGES, type SongLanguage } from "@/lib/music/generators";

/** What the administrator states from the provider's documentation. */
export interface RunwareMusicConfig {
  /** The documentation lists MP3 as an output format. */
  mp3: boolean;
  /** A text description alone is enough: no reference recording, voice or other required input. */
  textOnly: boolean;
  /** "switch" = settings.instrumental; "prompt" = asked in the description only. */
  instrumental: "switch" | "prompt" | "none";
  /** "settings" = settings.lyrics; "prompt" = appended to the description. */
  lyrics: "settings" | "prompt" | "none";
  /** settings.lyricsOptimizer: the model writes the lyrics itself. */
  autoLyrics: boolean;
  promptMax: number | null;
  lyricsMax: number | null;
  /** The top-level `duration` input, in seconds; both null = the model has none. */
  durationMin: number | null;
  durationMax: number | null;
  /** Song languages the documentation states; null = it states no list. */
  languages: SongLanguage[] | null;
}

/** v1 mapping of a shared music request onto one Runware music model. */
export interface RunwareMusicProfile {
  v: 1;
  kind: "runware_music";
  instrumental: "switch" | "prompt" | "none";
  lyrics: "settings" | "prompt" | "none";
  autoLyrics: boolean;
  promptMax?: number;
  lyricsMax?: number;
  duration?: { min: number; max: number };
  /** Absent = the provider documents no language list. */
  languages?: SongLanguage[];
  format: "MP3";
}

export const EMPTY_RUNWARE_MUSIC_CONFIG: RunwareMusicConfig = {
  mp3: false, textOnly: false, instrumental: "none", lyrics: "none", autoLyrics: false,
  promptMax: null, lyricsMax: null, durationMin: null, durationMax: null, languages: null,
};

export type RunwareMusicProblem =
  | "audio_format" | "required_input" | "music_capability" | "auto_lyrics_mapping"
  | "music_duration_range" | "text_limit" | "language_list";

export type RunwareMusicResult =
  | { ok: true; profile: RunwareMusicProfile }
  | { ok: false; missing: RunwareMusicProblem };

const whole = (value: unknown, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= max;

/**
 * Turns the administrator's statements into a profile, or names the first
 * thing that keeps the model a draft. Nothing is taken from the model's name
 * and nothing outside the fixed choices is accepted.
 */
export function runwareMusicProfile(raw: unknown): RunwareMusicResult {
  const config = (raw && typeof raw === "object" ? raw : {}) as Partial<RunwareMusicConfig>;
  if (config.mp3 !== true) return { ok: false, missing: "audio_format" };
  if (config.textOnly !== true) return { ok: false, missing: "required_input" };
  const instrumental = config.instrumental;
  const lyrics = config.lyrics;
  if (instrumental !== "switch" && instrumental !== "prompt" && instrumental !== "none") return { ok: false, missing: "music_capability" };
  if (lyrics !== "settings" && lyrics !== "prompt" && lyrics !== "none") return { ok: false, missing: "music_capability" };
  if (instrumental === "none" && lyrics === "none") return { ok: false, missing: "music_capability" };
  // The lyrics optimizer belongs to the separate lyrics field; without that field there is nothing to switch.
  if (config.autoLyrics === true && lyrics !== "settings") return { ok: false, missing: "auto_lyrics_mapping" };

  const profile: RunwareMusicProfile = {
    v: 1, kind: "runware_music", instrumental, lyrics, autoLyrics: config.autoLyrics === true, format: "MP3",
  };
  for (const [key, value] of [["promptMax", config.promptMax], ["lyricsMax", config.lyricsMax]] as const) {
    if (value === null || value === undefined) continue;
    if (!whole(value, 100_000)) return { ok: false, missing: "text_limit" };
    if (key === "lyricsMax" && lyrics === "none") continue;
    profile[key] = value;
  }
  const min = config.durationMin ?? null;
  const max = config.durationMax ?? null;
  if (min !== null || max !== null) {
    if (!whole(min, 3600) || !whole(max, 3600) || max < min) return { ok: false, missing: "music_duration_range" };
    profile.duration = { min, max };
  }
  if (config.languages !== null && config.languages !== undefined) {
    if (!Array.isArray(config.languages)) return { ok: false, missing: "language_list" };
    const given: readonly string[] = config.languages;
    const stated = SONG_LANGUAGES.filter((language) => given.includes(language));
    if (stated.length !== new Set(given).size) return { ok: false, missing: "language_list" };
    // A stated list without any of the site's languages leaves no song language to allow.
    if (lyrics !== "none" && !stated.length) return { ok: false, missing: "language_list" };
    if (lyrics !== "none") profile.languages = stated;
  }
  return { ok: true, profile };
}

/** The form values behind a stored profile, so editing starts from what was saved. */
export function runwareMusicConfigOf(profile: RunwareMusicProfile): RunwareMusicConfig {
  return {
    mp3: true, textOnly: true, instrumental: profile.instrumental, lyrics: profile.lyrics, autoLyrics: profile.autoLyrics,
    promptMax: profile.promptMax ?? null, lyricsMax: profile.lyricsMax ?? null,
    durationMin: profile.duration?.min ?? null, durationMax: profile.duration?.max ?? null,
    languages: profile.languages ? [...profile.languages] : null,
  };
}
