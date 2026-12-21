import { describe, expect, it } from "vitest";
import type { CustomGeneratorRecord } from "@/lib/admin/generators/custom";
import { EMPTY_RUNWARE_MUSIC_CONFIG, runwareMusicConfigOf, runwareMusicProfile, type RunwareMusicConfig } from "@/lib/admin/generators/runware-music";
import { allowedSongLanguages, customMusicModel, musicModelAccepts } from "./generators";
import { runwareMusicTask } from "./runware-profile";

const config: RunwareMusicConfig = {
  ...EMPTY_RUNWARE_MUSIC_CONFIG, mp3: true, textOnly: true, instrumental: "switch", lyrics: "settings", autoLyrics: true,
  lyricsMax: 100, durationMin: 10, durationMax: 120, languages: ["en", "de"],
};
const built = runwareMusicProfile(config);
if (!built.ok) throw new Error("fixture");
const profile = built.profile;
const TASK = "11111111-1111-4111-8111-111111111111";
const vocal = { kind: "vocal" as const, language: "en" as const, prompt: "A birthday song", lyrics: "La la", seconds: 60 };
const record = (over: Partial<CustomGeneratorRecord> = {}): CustomGeneratorRecord => ({
  key: "cx_0123456789abcdef", provider: "Runware", model: "vendor:music@1", displayName: "New music",
  capability: "music", contract: "runware_music", functions: ["shared_music.composition"],
  active: true, retired: false, costUsd: null, source: "manual", profile, ...over,
});

describe("added Runware music model settings", () => {
  it("keeps a model a draft until MP3 and a text-only request are confirmed", () => {
    expect(runwareMusicProfile(EMPTY_RUNWARE_MUSIC_CONFIG)).toEqual({ ok: false, missing: "audio_format" });
    expect(runwareMusicProfile({ ...config, textOnly: false })).toEqual({ ok: false, missing: "required_input" });
    expect(runwareMusicProfile({ ...config, instrumental: "none", lyrics: "none", autoLyrics: false })).toEqual({ ok: false, missing: "music_capability" });
  });

  it("refuses settings outside the fixed choices", () => {
    expect(runwareMusicProfile({ ...config, lyrics: "prompt" })).toEqual({ ok: false, missing: "auto_lyrics_mapping" });
    expect(runwareMusicProfile({ ...config, durationMax: null })).toEqual({ ok: false, missing: "music_duration_range" });
    expect(runwareMusicProfile({ ...config, durationMin: 200 })).toEqual({ ok: false, missing: "music_duration_range" });
    expect(runwareMusicProfile({ ...config, promptMax: 1.5 })).toEqual({ ok: false, missing: "text_limit" });
    expect(runwareMusicProfile({ ...config, languages: ["en", "xx"] as never })).toEqual({ ok: false, missing: "language_list" });
    expect(runwareMusicProfile({ ...config, languages: [] })).toEqual({ ok: false, missing: "language_list" });
    expect(runwareMusicProfile({ ...config, instrumental: "anything" as never })).toEqual({ ok: false, missing: "music_capability" });
  });

  it("round-trips a stored profile into the form", () => {
    expect(runwareMusicProfile(runwareMusicConfigOf(profile))).toEqual({ ok: true, profile });
  });
});

describe("added Runware music model requests", () => {
  it("sends only the documented parts the profile names", () => {
    expect(runwareMusicTask(profile, "vendor:music@1", vocal, TASK)).toEqual({ ok: true, task: {
      taskType: "audioInference", taskUUID: TASK, model: "vendor:music@1", outputType: "URL", outputFormat: "MP3",
      deliveryMethod: "async", numberResults: 1, includeCost: true,
      positivePrompt: "Song language: en.\nA birthday song", duration: 60, settings: { instrumental: false, lyrics: "La la" },
    } });
    const auto = runwareMusicTask(profile, "vendor:music@1", { ...vocal, lyrics: "" }, TASK);
    expect(auto.ok && auto.task["settings"]).toEqual({ instrumental: false, lyricsOptimizer: true });
    const instrumental = runwareMusicTask(profile, "vendor:music@1", { ...vocal, kind: "instrumental", lyrics: "", seconds: 600 }, TASK);
    expect(instrumental.ok && instrumental.task).toMatchObject({ duration: 120, settings: { instrumental: true } });
  });

  it("adds lyrics to the description for a model without a lyrics field and sends no settings", () => {
    const plain = runwareMusicProfile({ ...EMPTY_RUNWARE_MUSIC_CONFIG, mp3: true, textOnly: true, instrumental: "prompt", lyrics: "prompt" });
    if (!plain.ok) throw new Error("fixture");
    const sent = runwareMusicTask(plain.profile, "vendor:music@1", vocal, TASK);
    expect(sent.ok && sent.task["positivePrompt"]).toBe("Song language: en.\nA birthday song\nLyrics:\nLa la");
    expect(sent.ok && "settings" in sent.task).toBe(false);
    expect(sent.ok && "duration" in sent.task).toBe(false);
  });

  it("refuses a request outside the stated limits before anything is sent", () => {
    expect(runwareMusicTask(profile, "m:a@1", { ...vocal, language: "ru" }, TASK)).toEqual({ ok: false, code: "lyrics_not_supported" });
    expect(runwareMusicTask(profile, "m:a@1", { ...vocal, lyrics: "x".repeat(101) }, TASK)).toEqual({ ok: false, code: "lyrics_too_long" });
    expect(runwareMusicTask(profile, "m:a@1", { ...vocal, seconds: 5 }, TASK)).toEqual({ ok: false, code: "duration_not_supported" });
    const noAuto = { ...profile, autoLyrics: false };
    expect(runwareMusicTask(noAuto, "m:a@1", { ...vocal, lyrics: "" }, TASK)).toEqual({ ok: false, code: "lyrics_required" });
    const songsOnly = { ...profile, instrumental: "none" as const };
    expect(runwareMusicTask(songsOnly, "m:a@1", { ...vocal, kind: "instrumental" }, TASK)).toEqual({ ok: false, code: "instrumental_not_supported" });
  });
});

describe("added Runware music model eligibility", () => {
  it("reads capabilities and languages from the stored profile only", () => {
    const model = customMusicModel(record());
    expect(model).toMatchObject({ provider: "Runware", instrumental: true, lyrics: true, automaticLyrics: true, officialLanguages: ["de", "en"] });
    expect(allowedSongLanguages(model ?? undefined, ["ru", "en", "de"])).toEqual(["de", "en"]);
    expect(musicModelAccepts(model!, { ...vocal, language: "ru" })).toBe(false);
  });

  it("never runs a draft, a retired model or a model with another provider's profile", () => {
    expect(customMusicModel(record({ contract: null, profile: null }))).toBeNull();
    expect(customMusicModel(record({ retired: true }))).toBeNull();
    expect(customMusicModel(record({ provider: "Replicate" }))).toBeNull();
  });
});
