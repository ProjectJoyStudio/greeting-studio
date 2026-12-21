import { describe, expect, it } from "vitest";

import { assess, deriveReplicateVideoProfile, type CatalogModel } from "./catalog";

const base: CatalogModel = {
  provider: "Replicate", model: "owner/video", name: "video", description: null,
  capabilities: ["animation"], capabilitySource: "replicate_collection:image-to-video",
  inputFields: {
    image: { type: "string", format: "uri" },
    prompt: { type: "string" },
    duration: { type: "integer", min: 2, max: 10 },
  },
  outputKind: "uri", limits: { version: "abc" }, pricing: null, origin: "listing",
  providerStatus: "listed", providerStatusNote: null,
  firstSeenAt: "2026-01-01T00:00:00Z", lastSeenAt: "2026-01-01T00:00:00Z",
};

describe("catalog compatibility", () => {
  it("is ready only when the published schema covers picture, prompt and every sold length", () => {
    expect(assess(base, "live_cards.animation")?.state).toBe("ready");
    const short = { ...base, inputFields: { ...base.inputFields!, duration: { type: "integer", enum: [5, 10] } } };
    expect(assess(short, "live_cards.animation")).toMatchObject({ state: "needs_adapter", reason: "duration_range" });
  });

  it("does not offer a model for a function it cannot serve", () => {
    expect(assess(base, "greeting_cards.image")).toBeNull();
    expect(assess({ ...base, capabilities: ["image"] }, "live_cards.animation")).toBeNull();
  });

  it("never calls a model ready without provider metadata", () => {
    expect(assess({ ...base, inputFields: null }, "live_cards.animation")?.state).toBe("unverified");
    expect(assess({ ...base, capabilities: [] }, "live_cards.animation")?.state).toBe("unverified");
    expect(deriveReplicateVideoProfile({ ...base, limits: null }).ok).toBe(false);
  });

  it("reports a provider-confirmed retirement as unavailable", () => {
    expect(assess({ ...base, providerStatus: "deprecated" }, "live_cards.animation")?.state).toBe("unavailable");
  });
});

import { deriveReplicateMusicProfile, musicProfileCapabilities } from "./catalog";

const music: CatalogModel = {
  ...base, model: "owner/music", name: "music", capabilities: ["music"],
  capabilitySource: "replicate_collection:ai-music-generation",
  inputFields: {
    prompt: { type: "string", required: true, maxLength: 2000 },
    lyrics: { type: "string" },
    is_instrumental: { type: "boolean" },
    lyrics_optimizer: { type: "boolean" },
    output_format: { type: "string", enum: ["wav", "mp3"] },
    duration: { type: "integer", min: 10, max: 240 },
  },
};

describe("added Replicate music models", () => {
  it("maps only inputs the provider published and reads capabilities from them", () => {
    const derived = deriveReplicateMusicProfile(music);
    expect(derived.ok).toBe(true);
    if (!derived.ok) return;
    expect(derived.profile).toMatchObject({ version: "abc", prompt: "prompt", promptMax: 2000, instrumental: "is_instrumental", autoLyrics: "lyrics_optimizer", format: { field: "output_format", value: "mp3" } });
    expect(musicProfileCapabilities(derived.profile)).toEqual({ vocal: true, instrumental: "switch", automaticLyrics: true, lyricsRequired: false });
    expect(assess(music, "shared_music.composition")?.state).toBe("ready");
  });

  it("never offers songs for a model without a lyrics input", () => {
    const { lyrics: _l, is_instrumental: _i, lyrics_optimizer: _o, ...fields } = music.inputFields!;
    const derived = deriveReplicateMusicProfile({ ...music, inputFields: fields });
    expect(derived.ok && musicProfileCapabilities(derived.profile)).toEqual({ vocal: false, instrumental: "prompt", automaticLyrics: false, lyricsRequired: false });
  });

  it("keeps a model without MP3 output, with an unmapped required input or without details as a draft", () => {
    const fields = music.inputFields!;
    expect(assess({ ...music, inputFields: { ...fields, output_format: { type: "string", enum: ["wav"] } } }, "shared_music.composition")).toMatchObject({ state: "needs_adapter", reason: "audio_format" });
    expect(assess({ ...music, inputFields: { ...fields, song_file: { type: "string", required: true } } }, "shared_music.composition")).toMatchObject({ state: "needs_adapter", reason: "required_input" });
    expect(assess({ ...music, inputFields: { ...fields, duration: { type: "integer", required: true } } }, "shared_music.composition")).toMatchObject({ state: "needs_adapter", reason: "music_duration_range" });
    expect(assess({ ...music, inputFields: null }, "shared_music.composition")?.state).toBe("unverified");
    expect(assess({ ...music, provider: "Runware" }, "shared_music.composition")).toMatchObject({ state: "needs_adapter", reason: "audio_contract" });
  });
});
