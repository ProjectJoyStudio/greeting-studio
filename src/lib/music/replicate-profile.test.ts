import { describe, expect, it } from "vitest";
import type { ReplicateMusicProfile } from "@/lib/admin/generators/catalog";
import type { CustomGeneratorRecord } from "@/lib/admin/generators/custom";
import { mergeGeneratorSettings } from "@/lib/admin/generators/settings";
import { customMusicModel, musicModelAccepts } from "./generators";
import { profiledDuration, profiledMusicInput } from "./replicate-profile";

const profile: ReplicateMusicProfile = {
  v: 1, kind: "replicate_music", version: "ver1", prompt: "prompt",
  lyrics: { field: "lyrics", required: false, max: 100 },
  instrumental: "is_instrumental",
  duration: { field: "duration", unit: "s", rule: { min: 10, max: 120 } },
  format: { field: "output_format", value: "mp3" }, output: "uri",
};
const record = (over: Partial<CustomGeneratorRecord> = {}): CustomGeneratorRecord => ({
  key: "cx_0123456789abcdef", provider: "Replicate", model: "vendor/new-music", displayName: "New music",
  capability: "music", contract: "replicate_music", functions: ["shared_music.composition"],
  active: true, retired: false, costUsd: null, source: "manual", profile, ...over,
});
const vocal = { kind: "vocal" as const, language: "ru" as const, prompt: "A birthday song", lyrics: "La la", seconds: 60 };

describe("added Replicate music model requests", () => {
  it("sends only mapped inputs", () => {
    const built = profiledMusicInput(profile, vocal);
    expect(built).toEqual({ ok: true, input: { prompt: "Song language: ru.\nA birthday song", output_format: "mp3", lyrics: "La la", is_instrumental: false, duration: 60 } });
    const instrumental = profiledMusicInput(profile, { ...vocal, kind: "instrumental", lyrics: "" });
    expect(instrumental.ok && instrumental.input).toEqual({ prompt: "Instrumental only. No vocals.\nA birthday song", output_format: "mp3", is_instrumental: true, duration: 60 });
  });

  it("refuses a request outside the model's stated limits before anything is sent", () => {
    expect(profiledMusicInput(profile, { ...vocal, lyrics: "x".repeat(101) })).toEqual({ ok: false, code: "lyrics_too_long" });
    expect(profiledMusicInput(profile, { ...vocal, lyrics: "" })).toEqual({ ok: false, code: "lyrics_required" });
    expect(profiledMusicInput(profile, { ...vocal, seconds: 5 })).toEqual({ ok: false, code: "duration_not_supported" });
    const { lyrics: _lyrics, ...promptOnly } = profile;
    expect(profiledMusicInput(promptOnly, vocal)).toEqual({ ok: false, code: "lyrics_not_supported" });
  });

  it("never asks for more than the order allows or the model accepts", () => {
    expect(profiledDuration(profile.duration!, 300)).toBe(120);
    expect(profiledDuration({ field: "d", unit: "ms", rule: { values: [30000, 60000, 180000] } }, 90)).toBe(60000);
    expect(profiledDuration({ field: "d", unit: "s", rule: { values: [30, 60] } }, 20)).toBeNull();
  });

  it("is not a music model while it is a draft, retired or without its profile", () => {
    expect(customMusicModel(record())?.lyrics).toBe(true);
    expect(customMusicModel(record({ profile: null }))).toBeNull();
    expect(customMusicModel(record({ contract: null }))).toBeNull();
    expect(customMusicModel(record({ retired: true }))).toBeNull();
    expect(musicModelAccepts(customMusicModel(record())!, { ...vocal, lyrics: "" })).toBe(false);
  });

  it("keeps saved song languages for an added model and never switches it on from settings", () => {
    const stored = { generators: { cx_0123456789abcdef: { enabled: true, songLanguages: ["ru", "xx"] } }, functions: { "shared_music.composition": { primary: "cx_0123456789abcdef", backup: null } } };
    const merged = mergeGeneratorSettings(stored, [record({ active: false })]);
    expect(merged.generators["cx_0123456789abcdef"]).toMatchObject({ enabled: false, songLanguages: ["ru"] });
    expect(merged.functions["shared_music.composition"]!.primary).toBe("cx_0123456789abcdef");
    expect(mergeGeneratorSettings(stored, [record({ profile: null })]).functions["shared_music.composition"]!.primary).toBeNull();
  });
});
