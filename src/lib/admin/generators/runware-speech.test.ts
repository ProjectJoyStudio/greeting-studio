import { describe, expect, it } from "vitest";
import { assess, type CatalogModel } from "./catalog";
import { contractFor, servedFunctions, type CustomGeneratorRecord } from "./custom";
import {
  EMPTY_RUNWARE_SPEECH_CONFIG,
  runwareSpeechConfigOf,
  runwareSpeechProfile,
  runwareSpeechTask,
  speechRefusal,
  type RunwareSpeechConfig,
} from "./runware-speech";

const reference: RunwareSpeechConfig = {
  ...EMPTY_RUNWARE_SPEECH_CONFIG, mp3: true, voice: "reference", transcript: "with_text", personal: true,
  language: "none", languages: ["en", "ru", "de"], speed: "speech", speedMin: 0.5, speedMax: 2, textMax: 3000,
};
const library: RunwareSpeechConfig = {
  ...EMPTY_RUNWARE_SPEECH_CONFIG, mp3: true, voice: "library", language: "code", languages: ["en", "ru"], speed: "none", textMax: 5000,
};
const profileOf = (config: RunwareSpeechConfig) => {
  const built = runwareSpeechProfile(config);
  if (!built.ok) throw new Error("fixture");
  return built.profile;
};
const TASK = "11111111-1111-4111-8111-111111111111";
const FN = "personal_video.voice";
const recording = { audio: "data:audio/mpeg;base64,AAAA", text: "Hello, this is my voice." };
const ask = { personal: false, voiceStudio: "elevenlabs", language: "en", characters: 120 };

describe("added Runware speech model settings", () => {
  it("keeps a model a draft until every needed statement is made", () => {
    expect(runwareSpeechProfile(EMPTY_RUNWARE_SPEECH_CONFIG)).toEqual({ ok: false, missing: "speech_format" });
    expect(runwareSpeechProfile({ ...reference, voice: "unset" })).toEqual({ ok: false, missing: "speech_voice" });
    expect(runwareSpeechProfile({ ...reference, transcript: "unset" })).toEqual({ ok: false, missing: "speech_reference" });
    expect(runwareSpeechProfile({ ...reference, language: "unset" })).toEqual({ ok: false, missing: "speech_language" });
    expect(runwareSpeechProfile({ ...reference, speed: "unset" })).toEqual({ ok: false, missing: "speech_speed" });
    expect(runwareSpeechProfile({ ...reference, speedMin: 1.1 })).toEqual({ ok: false, missing: "speech_speed" });
    expect(runwareSpeechProfile({ ...reference, textMax: null })).toEqual({ ok: false, missing: "speech_text_limit" });
  });

  it("never accepts a model that only has voices of its own", () => {
    expect(runwareSpeechProfile({ ...library, voice: "own" })).toEqual({ ok: false, missing: "speech_own_voices" });
  });

  it("sends a language code only to a model with a stated language list", () => {
    expect(runwareSpeechProfile({ ...library, languages: null })).toEqual({ ok: false, missing: "speech_language_list" });
    expect(runwareSpeechProfile({ ...library, languages: ["en", "English"] })).toEqual({ ok: false, missing: "speech_language_list" });
    expect(runwareSpeechProfile({ ...reference, languages: null }).ok).toBe(true);
  });

  it("restores the entered settings from a stored profile", () => {
    expect(runwareSpeechConfigOf(profileOf(reference))).toEqual({ ...reference, languages: ["de", "en", "ru"] });
    expect(runwareSpeechConfigOf(profileOf(library))).toEqual(library);
  });
});

describe("which requests an added speech model may speak", () => {
  it("speaks a customer's own voice only from a recording and only when allowed", () => {
    expect(speechRefusal(profileOf(reference), { ...ask, personal: true })).toBeNull();
    expect(speechRefusal(profileOf({ ...reference, personal: false }), { ...ask, personal: true })).toBe("personal_voice");
    expect(speechRefusal(profileOf(library), { ...ask, personal: true })).toBe("personal_voice");
  });

  it("never speaks a voice of another studio under a library identifier", () => {
    expect(speechRefusal(profileOf(library), ask)).toBeNull();
    expect(speechRefusal(profileOf(library), { ...ask, voiceStudio: "other" })).toBe("voice_not_offered");
  });

  it("refuses a language outside the stated list and a text over the limit", () => {
    expect(speechRefusal(profileOf(reference), { ...ask, language: "fr" })).toBe("language");
    expect(speechRefusal(profileOf(reference), { ...ask, characters: 3001 })).toBe("text_too_long");
    expect(speechRefusal(profileOf(reference), { ...ask, characters: 3000 })).toBeNull();
  });
});

describe("the request of an added speech model", () => {
  it("reproduces the chosen voice from its recording and names no other voice", () => {
    const task = runwareSpeechTask("fishaudio:s3@pro", profileOf(reference), {
      taskUUID: TASK, text: "Happy birthday!", voiceId: "EXAVITQu4vr4xnSDxMaL", language: "en", speed: 1.15, reference: recording,
    });
    expect(task).toEqual({
      taskType: "audioInference", taskUUID: TASK, model: "fishaudio:s3@pro",
      speech: { text: "Happy birthday!", speed: 1.15 },
      inputs: { referenceVoices: [{ audio: recording.audio, text: recording.text }] },
      outputType: "URL", outputFormat: "MP3", deliveryMethod: "sync", includeCost: true,
    });
  });

  it("says nothing when the recording of the chosen voice is missing", () => {
    expect(() => runwareSpeechTask("fishaudio:s3@pro", profileOf(reference), {
      taskUUID: TASK, text: "Hi", voiceId: "v", language: "en", reference: null,
    })).toThrow("voice_reference_unavailable");
  });

  it("sends the library voice's own identifier and the language code", () => {
    const task = runwareSpeechTask("elevenlabs:1@1", profileOf(library), {
      taskUUID: TASK, text: "Привет!", voiceId: "EXAVITQu4vr4xnSDxMaL", language: "ru-RU", speed: 1.2, reference: recording,
    });
    expect(task["speech"]).toEqual({ text: "Привет!", voice: "EXAVITQu4vr4xnSDxMaL", language: "ru" });
    expect(task["inputs"]).toBeUndefined();
  });

  it("keeps the pace inside the documented range", () => {
    const speech = (speed: number) => runwareSpeechTask("a:b@c", profileOf({ ...reference, speedMin: 0.8, speedMax: 1.1 }), {
      taskUUID: TASK, text: "Hi", voiceId: "v", language: "en", speed, reference: recording,
    })["speech"] as Record<string, unknown>;
    expect(speech(1.5)["speed"]).toBe(1.1);
    expect(speech(0.5)["speed"]).toBe(0.8);
    expect(speech(1)["speed"]).toBeUndefined();
  });
});

describe("registration of an added Runware speech model", () => {
  const model: CatalogModel = {
    provider: "Runware", model: "fishaudio:s3@pro", name: "Fish Audio S3 Pro", capabilities: ["speech"],
    providerStatus: "available",
  } as unknown as CatalogModel;

  it("is offered only after its settings are entered", () => {
    expect(contractFor("Runware", "speech")?.id).toBe("runware_speech");
    expect(assess(model, FN)).toMatchObject({ state: "unverified", reason: "runware_speech_setup" });
  });

  it("serves the voice function only with a stored profile", () => {
    const record: CustomGeneratorRecord = {
      key: "cx_0123456789abcdef", provider: "Runware", model: "fishaudio:s3@pro", displayName: "Fish Audio S3 Pro",
      capability: "speech", contract: "runware_speech", functions: [FN], active: false, retired: false,
      costUsd: null, source: "manual", profile: null,
    };
    expect(servedFunctions(record)).toEqual([]);
    expect(servedFunctions({ ...record, profile: profileOf(reference) })).toEqual([FN]);
  });
});
