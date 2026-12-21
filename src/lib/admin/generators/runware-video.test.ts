import { describe, expect, it } from "vitest";
import { assess, type CatalogModel } from "./catalog";
import { contractFor, servedFunctions, type CustomGeneratorRecord } from "./custom";
import {
  EMPTY_RUNWARE_VIDEO_CONFIG,
  runwareVideoConfigOf,
  runwareVideoProfile,
  runwareVideoTask,
  type RunwareVideoConfig,
} from "./runware-video";

const config: RunwareVideoConfig = {
  ...EMPTY_RUNWARE_VIDEO_CONFIG, firstFrame: true, mp4: true, durationMin: 3, durationMax: 10,
  size: "resolution", resolution: "720p", sound: "provider_sound", section: "klingai",
};
const built = runwareVideoProfile(config);
if (!built.ok) throw new Error("fixture");
const profile = built.profile;
const TASK = "11111111-1111-4111-8111-111111111111";
const ask = { imageUrl: "https://files.example/card.jpg", prompt: "Snow falls gently", durationSeconds: 5, aspectRatio: "4:5" };
const sizes = { "1:1": { width: 960, height: 960 }, "4:5": { width: 832, height: 1088 }, "9:16": { width: 720, height: 1280 }, "16:9": { width: 1280, height: 720 } };

describe("added Runware animation model settings", () => {
  it("keeps a model a draft until every needed statement is made", () => {
    expect(runwareVideoProfile(EMPTY_RUNWARE_VIDEO_CONFIG)).toEqual({ ok: false, missing: "video_input" });
    expect(runwareVideoProfile({ ...config, mp4: false })).toEqual({ ok: false, missing: "video_format" });
    expect(runwareVideoProfile({ ...config, durationMin: null })).toEqual({ ok: false, missing: "video_durations" });
    expect(runwareVideoProfile({ ...config, size: "unset" })).toEqual({ ok: false, missing: "video_size" });
    expect(runwareVideoProfile({ ...config, size: "resolution", resolution: null })).toEqual({ ok: false, missing: "video_size" });
    expect(runwareVideoProfile({ ...config, sound: "unset" })).toEqual({ ok: false, missing: "video_sound" });
  });

  it("requires all three Live Cards lengths: 3, 5 and 7 seconds", () => {
    expect(runwareVideoProfile({ ...config, durationMin: 5, durationMax: 10 })).toEqual({ ok: false, missing: "video_duration_cover" });
    expect(runwareVideoProfile({ ...config, durationMin: null, durationMax: null, durations: [5, 10] })).toEqual({ ok: false, missing: "video_duration_cover" });
    expect(runwareVideoProfile({ ...config, durationMin: null, durationMax: null, durations: [3, 5, 7, 10] }).ok).toBe(true);
  });

  it("accepts a provider section only as a plain identifier", () => {
    for (const section of ["", "kling ai", "a.b", "https://x", "Klingai", "../x"]) {
      expect(runwareVideoProfile({ ...config, section })).toEqual({ ok: false, missing: "video_section" });
    }
  });

  it("requires a matching size for every card shape when exact sizes are chosen", () => {
    expect(runwareVideoProfile({ ...config, size: "dimensions", dimensions: { "1:1": sizes["1:1"] } })).toEqual({ ok: false, missing: "video_dimensions" });
    expect(runwareVideoProfile({ ...config, size: "dimensions", dimensions: { ...sizes, "9:16": { width: 1280, height: 720 } } })).toEqual({ ok: false, missing: "video_dimensions" });
    expect(runwareVideoProfile({ ...config, size: "dimensions", dimensions: sizes }).ok).toBe(true);
  });

  it("restores the entered settings from a stored profile", () => {
    expect(runwareVideoProfile(runwareVideoConfigOf(profile))).toEqual({ ok: true, profile });
  });
});

describe("added Runware animation request", () => {
  it("sends the picture, the chosen length and silence exactly as stored", () => {
    expect(runwareVideoTask("vendor:video@1", profile, ask, TASK)).toEqual({ ok: true, task: {
      taskType: "videoInference", taskUUID: TASK, model: "vendor:video@1", positivePrompt: "Snow falls gently",
      inputs: { frameImages: ["https://files.example/card.jpg"] }, duration: 5, numberResults: 1,
      outputType: "URL", outputFormat: "MP4", deliveryMethod: "async", includeCost: true,
      resolution: "720p", providerSettings: { klingai: { sound: false } },
    } });
  });

  it("never changes the chosen length: an uncovered length is refused before sending", () => {
    expect(runwareVideoTask("vendor:video@1", profile, { ...ask, durationSeconds: 12 }, TASK)).toEqual({ ok: false, code: "unsupported_duration" });
  });

  it("sends the exact size of the card's shape, or nothing at all", () => {
    const exact = runwareVideoProfile({ ...config, size: "dimensions", dimensions: sizes, sound: "settings", section: "" });
    if (!exact.ok) throw new Error("fixture");
    const sent = runwareVideoTask("vendor:video@1", exact.profile, ask, TASK);
    expect(sent.ok && sent.task).toMatchObject({ width: 832, height: 1088, settings: { audio: false } });
    expect(sent.ok && "resolution" in sent.task).toBe(false);
    expect(runwareVideoTask("vendor:video@1", exact.profile, { ...ask, aspectRatio: "21:9" }, TASK)).toEqual({ ok: false, code: "unsupported_shape" });
  });
});

describe("added Runware animation model registration", () => {
  const record = (over: Partial<CustomGeneratorRecord> = {}): CustomGeneratorRecord => ({
    key: "cx_0123456789abcdef", provider: "Runware", model: "vendor:video@1", displayName: "New animation",
    capability: "animation", contract: "runware_video", functions: ["live_cards.animation"],
    active: false, retired: false, costUsd: null, source: "manual", profile, ...over,
  });

  it("serves Live Cards animation only with a stored profile", () => {
    expect(contractFor("Runware", "animation")?.id).toBe("runware_video");
    expect(servedFunctions(record())).toEqual(["live_cards.animation"]);
    expect(servedFunctions(record({ profile: null }))).toEqual([]);
  });

  it("is never shown as ready from the catalog alone", () => {
    const model = { provider: "Runware", model: "vendor:video@1", name: "New", capabilities: ["animation"], providerStatus: "listed" } as unknown as CatalogModel;
    expect(assess(model, "live_cards.animation")).toMatchObject({ state: "unverified", reason: "runware_video_setup" });
  });
});
