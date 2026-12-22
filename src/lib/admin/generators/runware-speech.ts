// ---------------------------------------------------------------------------
// Added Runware speech models for the Personal Video voice (client-safe: no
// keys, no network calls).
//
// Runware publishes no machine-readable description of a speech model's
// inputs, so a Super Admin enters what the model's documentation page states.
// The choices below are the only request parts the Runware speech adapter can
// send: the documented audioInference fields speech.text, speech.voice,
// speech.language, speech.speed, inputs.referenceVoices and MP3 output. There
// is no free-form parameter name and no address to enter.
//
// The customer's chosen voice is never replaced. A model either reproduces it
// from the authorized recording Project Joy already holds for that voice, or
// speaks it under the library voice's own identifier. A model that only has
// voices of its own cannot speak a chosen voice and stays a draft.
// ---------------------------------------------------------------------------

/** The studio whose voices fill the Project Joy voice library. */
export const LIBRARY_VOICE_STUDIO = "elevenlabs";

/** What the administrator states from the provider's documentation. */
export interface RunwareSpeechConfig {
  /** The documentation lists MP3 as an output format. */
  mp3: boolean;
  /**
   * "reference" = the voice is reproduced from a recording in inputs.referenceVoices;
   * "library" = speech.voice accepts the identifiers of the library voices themselves;
   * "own" = the model only has voices of its own.
   */
  voice: "unset" | "reference" | "library" | "own";
  /** Reference recording only: sent with the sentence spoken in it, or alone. */
  transcript: "unset" | "with_text" | "audio_only";
  /** Reference recording only: the model may also reproduce a customer's own recorded voice. */
  personal: boolean;
  /** "code" = a two-letter code in speech.language; "none" = the model finds the language itself. */
  language: "unset" | "none" | "code";
  /** Two-letter codes of the languages the documentation states; null = it states no list. */
  languages: string[] | null;
  /** "speech" = speech.speed; "none" = the model has no pace setting. */
  speed: "unset" | "none" | "speech";
  speedMin: number | null;
  speedMax: number | null;
  /** Longest text of one request, in characters. */
  textMax: number | null;
}

/** v1 mapping of one voice request onto one Runware speech model. */
export interface RunwareSpeechProfile {
  v: 1;
  kind: "runware_speech";
  voice: "reference" | "library";
  /** Reference recording only: true = sent with its transcript. */
  transcript?: boolean;
  /** True = may also reproduce a customer's own recorded voice. */
  personal: boolean;
  language: "none" | "code";
  /** Absent = the provider documents no language list. */
  languages?: string[];
  /** Absent = the model has no pace setting. */
  speed?: { min: number; max: number };
  textMax: number;
  format: "MP3";
}

export const EMPTY_RUNWARE_SPEECH_CONFIG: RunwareSpeechConfig = {
  mp3: false, voice: "unset", transcript: "unset", personal: false, language: "unset", languages: null,
  speed: "unset", speedMin: null, speedMax: null, textMax: null,
};

export type RunwareSpeechProblem =
  | "speech_format" | "speech_voice" | "speech_own_voices" | "speech_reference"
  | "speech_language" | "speech_language_list" | "speech_speed" | "speech_text_limit";

export type RunwareSpeechResult =
  | { ok: true; profile: RunwareSpeechProfile }
  | { ok: false; missing: RunwareSpeechProblem };

const CODE = /^[a-z]{2}$/;
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/**
 * Turns the administrator's statements into a profile, or names the first
 * thing that keeps the model a draft. Nothing is taken from the model's name
 * and nothing outside the fixed choices is accepted.
 */
export function runwareSpeechProfile(raw: unknown): RunwareSpeechResult {
  const config = (raw && typeof raw === "object" ? raw : {}) as Partial<RunwareSpeechConfig>;
  if (config.mp3 !== true) return { ok: false, missing: "speech_format" };
  // A model with voices of its own would speak with a voice the customer did not choose.
  if (config.voice === "own") return { ok: false, missing: "speech_own_voices" };
  if (config.voice !== "reference" && config.voice !== "library") return { ok: false, missing: "speech_voice" };
  const reference = config.voice === "reference";
  if (reference && config.transcript !== "with_text" && config.transcript !== "audio_only") return { ok: false, missing: "speech_reference" };
  if (config.language !== "none" && config.language !== "code") return { ok: false, missing: "speech_language" };

  let languages: string[] | undefined;
  if (config.languages !== null && config.languages !== undefined) {
    const given = config.languages;
    if (!Array.isArray(given) || given.length === 0 || given.length > 200) return { ok: false, missing: "speech_language_list" };
    if (given.some((code) => typeof code !== "string" || !CODE.test(code)) || new Set(given).size !== given.length) {
      return { ok: false, missing: "speech_language_list" };
    }
    languages = [...given].sort();
  }
  // A language code is only sent to a model whose documentation names the codes it takes.
  if (config.language === "code" && !languages) return { ok: false, missing: "speech_language_list" };

  if (config.speed !== "none" && config.speed !== "speech") return { ok: false, missing: "speech_speed" };
  let speed: { min: number; max: number } | undefined;
  if (config.speed === "speech") {
    const min = config.speedMin;
    const max = config.speedMax;
    if (!finite(min) || !finite(max) || min < 0.25 || max > 4 || min > 1 || max < 1) return { ok: false, missing: "speech_speed" };
    speed = { min, max };
  }
  const textMax = config.textMax;
  if (!finite(textMax) || !Number.isInteger(textMax) || textMax < 1 || textMax > 100_000) return { ok: false, missing: "speech_text_limit" };

  return {
    ok: true,
    profile: {
      v: 1, kind: "runware_speech", voice: config.voice,
      ...(reference ? { transcript: config.transcript === "with_text" } : {}),
      personal: reference && config.personal === true,
      language: config.language,
      ...(languages ? { languages } : {}),
      ...(speed ? { speed } : {}),
      textMax, format: "MP3",
    },
  };
}

/** The form values behind a stored profile, so editing starts from what was saved. */
export function runwareSpeechConfigOf(profile: RunwareSpeechProfile): RunwareSpeechConfig {
  return {
    mp3: true, voice: profile.voice,
    transcript: profile.voice !== "reference" ? "unset" : profile.transcript ? "with_text" : "audio_only",
    personal: profile.personal, language: profile.language,
    languages: profile.languages ? [...profile.languages] : null,
    speed: profile.speed ? "speech" : "none",
    speedMin: profile.speed?.min ?? null, speedMax: profile.speed?.max ?? null,
    textMax: profile.textMax,
  };
}

/** One voice request, as far as it decides whether a model may speak it. */
export interface SpeechAsk {
  /** True when the chosen voice is the customer's own recorded voice. */
  personal: boolean;
  /** The studio the chosen library voice belongs to. */
  voiceStudio: string;
  /** Language of the greeting. */
  language: string;
  /** Length of the text, in characters. */
  characters: number;
}

export type SpeechRefusal = "personal_voice" | "voice_not_offered" | "language" | "text_too_long";

/**
 * Why this model may not speak this request, or null when it may. A refused
 * request is never sent to the model and never adapted to it: the voice is not
 * exchanged, the text is not cut and the language is not guessed.
 */
export function speechRefusal(profile: RunwareSpeechProfile, ask: SpeechAsk): SpeechRefusal | null {
  if (ask.personal) {
    if (profile.voice !== "reference" || !profile.personal) return "personal_voice";
  } else if (profile.voice === "library" && ask.voiceStudio !== LIBRARY_VOICE_STUDIO) {
    return "voice_not_offered";
  }
  const code = ask.language.slice(0, 2).toLowerCase();
  if (profile.languages && !profile.languages.includes(code)) return "language";
  if (profile.language === "code" && !CODE.test(code)) return "language";
  if (!(ask.characters >= 1) || ask.characters > profile.textMax) return "text_too_long";
  return null;
}

export interface SpeechTaskInput {
  taskUUID: string;
  text: string;
  /** The chosen library voice's own identifier. */
  voiceId: string;
  language: string;
  /** Speaking pace, 1 = natural. */
  speed?: number | undefined;
  /** The authorized recording of the chosen voice, with the sentence spoken in it. */
  reference?: { audio: string; text: string } | null | undefined;
}

/**
 * The one Runware task of a voice request, built only from the stored profile.
 * Throws "voice_reference_unavailable" when a model that reproduces a voice
 * has no recording of it: it then says nothing rather than use another voice.
 */
export function runwareSpeechTask(model: string, profile: RunwareSpeechProfile, input: SpeechTaskInput): Record<string, unknown> {
  const speech: Record<string, unknown> = { text: input.text };
  let inputs: Record<string, unknown> | null = null;
  if (profile.voice === "reference") {
    const recording = input.reference;
    if (!recording?.audio || (profile.transcript && !recording.text)) throw new Error("voice_reference_unavailable");
    inputs = {
      referenceVoices: [profile.transcript ? { audio: recording.audio, text: recording.text.slice(0, 1000) } : { audio: recording.audio }],
    };
  } else {
    if (!input.voiceId) throw new Error("voice_not_available");
    speech["voice"] = input.voiceId;
  }
  if (profile.language === "code") speech["language"] = input.language.slice(0, 2).toLowerCase();
  const pace = Number(input.speed);
  if (profile.speed && Number.isFinite(pace) && pace > 0 && Math.abs(pace - 1) > 0.001) {
    // A pace outside what the model documents is brought to its nearest documented limit.
    const fitted = Math.round(Math.min(profile.speed.max, Math.max(profile.speed.min, pace)) * 100) / 100;
    if (Math.abs(fitted - 1) > 0.001) speech["speed"] = fitted;
  }
  return {
    taskType: "audioInference",
    taskUUID: input.taskUUID,
    model,
    speech,
    ...(inputs ? { inputs } : {}),
    outputType: "URL",
    outputFormat: profile.format,
    deliveryMethod: "sync",
    includeCost: true,
  };
}

/**
 * What a voice request carries about an added model: names and settings only —
 * never keys, the greeting text, a recording or any customer data.
 */
export interface RunwareSpeechSnapshot {
  /** Generator key of the added model. */
  key: string;
  /** The model identifier exactly as the provider accepts it. */
  model: string;
  profile: RunwareSpeechProfile;
  /** Provider cost of one request the Super Admin entered, when known. */
  costUsd: number | null;
}
