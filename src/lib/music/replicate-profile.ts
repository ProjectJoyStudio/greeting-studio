// Client-safe: builds the Replicate input of an added music model from its
// stored profile. Only inputs the provider published for that exact version
// are sent, and a request the model's stated limits do not cover is refused
// before anything leaves the server.
import type { ReplicateMusicProfile } from "@/lib/admin/generators/catalog";
import type { MusicRequest } from "./generators";

export type ProfiledMusicInput =
  | { ok: true; input: Record<string, unknown> }
  | { ok: false; code: "instrumental_not_supported" | "lyrics_not_supported" | "lyrics_required" | "prompt_too_long" | "lyrics_too_long" | "duration_not_supported" };

/** The same request wording the built-in models receive. */
export function musicPromptText(request: MusicRequest): string {
  const instruction = request.kind === "instrumental" ? "Instrumental only. No vocals." : `Song language: ${request.language}.`;
  return `${instruction}\n${request.prompt.trim()}`;
}

/** Longest length the model accepts that does not exceed what the order allows. */
export function profiledDuration(rule: NonNullable<ReplicateMusicProfile["duration"]>, seconds: number): number | null {
  const scale = rule.unit === "ms" ? 1000 : 1;
  const wanted = seconds * scale;
  if ("values" in rule.rule) {
    const fitting = rule.rule.values.filter((value) => value <= wanted);
    return fitting.length ? Math.max(...fitting) : null;
  }
  if (wanted < rule.rule.min) return null;
  return Math.min(wanted, rule.rule.max);
}

export function profiledMusicInput(profile: ReplicateMusicProfile, request: MusicRequest): ProfiledMusicInput {
  const prompt = musicPromptText(request);
  if (profile.promptMax && prompt.length > profile.promptMax) return { ok: false, code: "prompt_too_long" };
  const input: Record<string, unknown> = { [profile.prompt]: prompt, [profile.format.field]: profile.format.value };
  const lyrics = request.lyrics.trim();
  if (request.kind === "instrumental") {
    // A model whose lyrics are required cannot make music without them.
    if (profile.lyrics?.required) return { ok: false, code: "instrumental_not_supported" };
    if (profile.instrumental) input[profile.instrumental] = true;
    else if (profile.lyrics) return { ok: false, code: "instrumental_not_supported" };
  } else {
    if (!profile.lyrics) return { ok: false, code: "lyrics_not_supported" };
    if (!lyrics && !profile.autoLyrics) return { ok: false, code: "lyrics_required" };
    if (profile.lyrics.max && request.lyrics.length > profile.lyrics.max) return { ok: false, code: "lyrics_too_long" };
    if (lyrics) input[profile.lyrics.field] = request.lyrics;
    if (profile.instrumental) input[profile.instrumental] = false;
    if (profile.autoLyrics) input[profile.autoLyrics] = !lyrics;
  }
  if (profile.duration && typeof request.seconds === "number" && request.seconds > 0) {
    const value = profiledDuration(profile.duration, request.seconds);
    if (value === null) return { ok: false, code: "duration_not_supported" };
    input[profile.duration.field] = value;
  }
  return { ok: true, input };
}
