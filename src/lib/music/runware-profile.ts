// Client-safe: builds the Runware task of an added music model from its stored
// profile. Only the documented audioInference parts the profile names are
// sent, and a request the stated limits do not cover is refused before
// anything leaves the server.
import type { RunwareMusicProfile } from "@/lib/admin/generators/runware-music";
import type { MusicRequest } from "./generators";
import { musicPromptText, type ProfiledMusicInput } from "./replicate-profile";

export type RunwareMusicTask =
  | { ok: true; task: Record<string, unknown> }
  | Extract<ProfiledMusicInput, { ok: false }>;

export function runwareMusicTask(profile: RunwareMusicProfile, model: string, request: MusicRequest, taskId: string): RunwareMusicTask {
  const lyrics = request.lyrics.trim();
  let prompt = musicPromptText(request);
  const settings: Record<string, unknown> = {};
  if (request.kind === "instrumental") {
    if (profile.instrumental === "none") return { ok: false, code: "instrumental_not_supported" };
    if (profile.instrumental === "switch") settings["instrumental"] = true;
  } else {
    if (profile.lyrics === "none") return { ok: false, code: "lyrics_not_supported" };
    if (profile.languages && !profile.languages.includes(request.language)) return { ok: false, code: "lyrics_not_supported" };
    if (!lyrics && !profile.autoLyrics) return { ok: false, code: "lyrics_required" };
    if (profile.lyricsMax && request.lyrics.length > profile.lyricsMax) return { ok: false, code: "lyrics_too_long" };
    if (profile.instrumental === "switch") settings["instrumental"] = false;
    if (profile.lyrics === "prompt") prompt = `${prompt}\nLyrics:\n${request.lyrics}`;
    else if (lyrics) settings["lyrics"] = request.lyrics;
    else settings["lyricsOptimizer"] = true;
  }
  if (profile.promptMax && prompt.length > profile.promptMax) return { ok: false, code: "prompt_too_long" };
  const task: Record<string, unknown> = {
    taskType: "audioInference", taskUUID: taskId, model, outputType: "URL", outputFormat: profile.format,
    deliveryMethod: "async", numberResults: 1, includeCost: true, positivePrompt: prompt,
  };
  if (profile.duration && typeof request.seconds === "number" && request.seconds > 0) {
    // Longest length the model accepts that does not exceed what the order allows.
    if (request.seconds < profile.duration.min) return { ok: false, code: "duration_not_supported" };
    task["duration"] = Math.min(Math.floor(request.seconds), profile.duration.max);
  }
  if (Object.keys(settings).length) task["settings"] = settings;
  return { ok: true, task };
}
