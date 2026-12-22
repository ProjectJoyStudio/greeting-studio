import { describe, expect, it } from "vitest";
import { assess, type CatalogModel } from "./catalog";
import { contractFor, servedFunctions, type CustomGeneratorRecord } from "./custom";
import {
  EMPTY_FINAL_VIDEO_CONFIG,
  deriveReplicateFinalMapping,
  finalLengthAccepted,
  finalModelExcluded,
  finalStatements,
  finalVideoConfigOf,
  replicateFinalInput,
  replicateFinalProfile,
  runwareFinalProfile,
  runwareFinalTask,
  type FinalVideoConfig,
} from "./final-video";

const FN = "personal_video.final_video";
const TASK = "11111111-1111-4111-8111-111111111111";
const ask = { imageUrl: "https://files.example/scene.jpg", audioUrl: "https://files.example/greeting.mp3", prompt: "She smiles and speaks", seconds: 10 };

function replicate(fields: CatalogModel["inputFields"], patch: Partial<CatalogModel> = {}): CatalogModel {
  return {
    provider: "Replicate", model: "acme/talking-film", name: "talking-film", description: null,
    capabilities: ["talking_video"], capabilitySource: "collection", inputFields: fields, outputKind: "uri",
    limits: { version: "abc123" }, pricing: null, origin: "listing", providerStatus: "listed", providerStatusNote: null,
    firstSeenAt: "2026-01-01T00:00:00Z", lastSeenAt: "2026-01-01T00:00:00Z", ...patch,
  };
}

const FIELDS = {
  image: { type: "string", format: "uri", required: true },
  audio: { type: "string", format: "uri", required: true },
  prompt: { type: "string" },
  duration: { type: "integer", min: 3, max: 15 },
  aspect_ratio: { type: "string", enum: ["16:9", "9:16"] },
  resolution: { type: "string", enum: ["480p", "720p"] },
  generate_audio: { type: "boolean" },
};
const statements: FinalVideoConfig = { ...EMPTY_FINAL_VIDEO_CONFIG, keepsAudio: true, speaker: "scene", maxAudioSeconds: 15 };

describe("statements every final-film model needs", () => {
  it("names the first missing statement", () => {
    expect(finalStatements(EMPTY_FINAL_VIDEO_CONFIG)).toEqual({ ok: false, missing: "final_audio" });
    expect(finalStatements({ ...statements, speaker: "unset" })).toEqual({ ok: false, missing: "final_speaker" });
    expect(finalStatements({ ...statements, maxAudioSeconds: null })).toEqual({ ok: false, missing: "final_audio_length" });
    // Shorter than the longest film the product sells.
    expect(finalStatements({ ...statements, maxAudioSeconds: 14 })).toEqual({ ok: false, missing: "final_audio_length" });
    expect(finalStatements(statements)).toEqual({ ok: true, speaker: "scene", maxAudioSeconds: 15 });
  });
});

describe("added Replicate final-film models", () => {
  it("maps the request from the published description of one exact version", () => {
    const built = replicateFinalProfile(replicate(FIELDS), statements);
    if (!built.ok) throw new Error("fixture");
    expect(built.profile).toMatchObject({
      kind: "replicate_final", version: "abc123", image: "image", audio: "audio", prompt: "prompt",
      duration: { field: "duration", rule: { min: 3, max: 15 } },
      aspect: { field: "aspect_ratio", value: "16:9" }, resolution: { field: "resolution", value: "720p" },
      speaker: "scene", maxAudioSeconds: 15,
    });
    // The prepared sound travels; the model's own sound switch is never sent.
    expect(replicateFinalInput(built.profile, ask)).toEqual({
      ok: true,
      value: { image: ask.imageUrl, audio: ask.audioUrl, prompt: ask.prompt, duration: 10, aspect_ratio: "16:9", resolution: "720p" },
    });
  });

  it("names exactly what keeps a model unavailable", () => {
    const missing = (fields: CatalogModel["inputFields"], patch?: Partial<CatalogModel>) => {
      const result = deriveReplicateFinalMapping(replicate(fields, patch));
      return result.ok ? null : result.missing;
    };
    expect(missing(null)).toBe("details_not_loaded");
    expect(missing(FIELDS, { outputKind: "text" })).toBe("final_output");
    const { image: _i, ...noImage } = FIELDS; void _i;
    expect(missing(noImage)).toBe("final_image");
    // No sound input: the prepared greeting could not be carried.
    const { audio: _a, ...noAudio } = FIELDS; void _a;
    expect(missing(noAudio)).toBe("final_audio_input");
    expect(missing({ ...FIELDS, duration: { type: "integer", enum: [5, 10] } })).toBe("final_duration_cover");
    expect(missing({ ...FIELDS, duration: { type: "integer", min: 5, max: 10 } })).toBe("final_duration_cover");
    expect(missing({ ...FIELDS, aspect_ratio: { type: "string", enum: ["1:1", "9:16"] } })).toBe("final_ratio");
    expect(missing({ ...FIELDS, driving_video: { type: "string", required: true } })).toBe("final_required_input");
  });

  it("follows the sound when the model takes no length", () => {
    const { duration: _d, ...audioDriven } = FIELDS; void _d;
    const built = replicateFinalProfile(replicate(audioDriven), { ...statements, speaker: "avatar", maxAudioSeconds: 60 });
    if (!built.ok) throw new Error("fixture");
    expect(built.profile.duration).toBeUndefined();
    expect(finalLengthAccepted(built.profile, 15)).toBe(true);
    expect(finalLengthAccepted(built.profile, 61)).toBe(false);
  });

  it("stays unverified in the catalog until the statements are made", () => {
    expect(assess(replicate(FIELDS), FN)).toMatchObject({ state: "unverified", reason: "final_video_setup" });
    const { audio: _a, ...noAudio } = FIELDS; void _a;
    expect(assess(replicate(noAudio), FN)).toMatchObject({ state: "needs_adapter", reason: "final_audio_input" });
    expect(replicateFinalProfile(replicate(FIELDS), EMPTY_FINAL_VIDEO_CONFIG)).toEqual({ ok: false, missing: "final_audio", stated: true });
  });
});

const runware: FinalVideoConfig = {
  ...statements, firstFrame: true, mp4: true, duration: "seconds", durationMin: 2, durationMax: 15, size: "resolution", resolution: "720p",
};

describe("added Runware final-film models", () => {
  it("keeps a model a draft until every needed statement is made", () => {
    const missing = (config: unknown) => { const r = runwareFinalProfile(config); return r.ok ? null : r.missing; };
    expect(missing(EMPTY_FINAL_VIDEO_CONFIG)).toBe("final_input");
    expect(missing({ ...runware, keepsAudio: false })).toBe("final_audio");
    expect(missing({ ...runware, mp4: false })).toBe("final_format");
    expect(missing({ ...runware, duration: "unset" })).toBe("final_duration");
    expect(missing({ ...runware, durationMin: 6 })).toBe("final_duration");
    expect(missing({ ...runware, durationMax: 10 })).toBe("final_duration");
    expect(missing({ ...runware, size: "unset" })).toBe("final_size");
    expect(missing({ ...runware, size: "dimensions", width: 720, height: 720 })).toBe("final_size");
    expect(missing(runware)).toBeNull();
  });

  it("round-trips the entered settings", () => {
    const built = runwareFinalProfile(runware);
    if (!built.ok) throw new Error("fixture");
    expect(finalVideoConfigOf(built.profile)).toEqual(runware);
  });

  it("always carries the prepared sound and never a sound switch", () => {
    const built = runwareFinalProfile(runware);
    if (!built.ok) throw new Error("fixture");
    expect(runwareFinalTask("acme:film@1", built.profile, ask, TASK)).toEqual({
      ok: true,
      value: {
        taskType: "videoInference", taskUUID: TASK, model: "acme:film@1", positivePrompt: ask.prompt,
        inputs: { frameImages: [ask.imageUrl], audio: ask.audioUrl },
        numberResults: 1, outputType: "URL", outputFormat: "MP4", deliveryMethod: "async", includeCost: true,
        duration: 10, resolution: "720p",
      },
    });
    const follows = runwareFinalProfile({ ...runware, duration: "audio", durationMin: null, durationMax: null, size: "dimensions", resolution: null, width: 1280, height: 720 });
    if (!follows.ok) throw new Error("fixture");
    const task = runwareFinalTask("acme:film@1", follows.profile, ask, TASK);
    expect(task.ok && "duration" in task.value).toBe(false);
    expect(task.ok && task.value).toMatchObject({ width: 1280, height: 720 });
  });

  it("refuses a length the model does not take instead of changing it", () => {
    const built = runwareFinalProfile(runware);
    if (!built.ok) throw new Error("fixture");
    expect(runwareFinalTask("acme:film@1", built.profile, { ...ask, seconds: 16 }, TASK)).toEqual({ ok: false, code: "unsupported_duration" });
  });

  it("keeps the models ruled out for the final film ruled out", () => {
    expect(finalModelExcluded("Runware", "pixverse:1@8")).toBe(true);
    expect(finalModelExcluded("Runware", "KlingAI:kling-video@3-standard")).toBe(true);
    expect(finalModelExcluded("Runware", "alibaba:wan@2.6-flash")).toBe(false);
    expect(finalModelExcluded("Replicate", "pixverse:1@8")).toBe(false);
  });
});

describe("final-film contracts", () => {
  it("serve only the final film and only with a matching stored profile", () => {
    expect(contractFor("Replicate", "final_video")?.functions).toEqual([FN]);
    expect(contractFor("Runware", "final_video")?.functions).toEqual([FN]);
    const built = runwareFinalProfile(runware);
    if (!built.ok) throw new Error("fixture");
    const record: CustomGeneratorRecord = {
      key: "cx_0123456789abcdef", provider: "Runware", model: "acme:film@1", displayName: "Film", capability: "final_video",
      contract: "runware_final", functions: [FN], active: false, retired: false, costUsd: null, source: "manual", profile: built.profile,
    };
    expect(servedFunctions(record)).toEqual([FN]);
    expect(servedFunctions({ ...record, profile: null })).toEqual([]);
  });
});
