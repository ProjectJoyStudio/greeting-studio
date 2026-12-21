// Shared music adapter. Caller MUST persist its operation/attempt and task UUID
// before submit; these helpers never retry, charge, publish, or store output.
import { findMusicModel, musicGenerator, musicModelAccepts, type MusicGeneratorKey, type MusicModel, type MusicRequest } from "./generators";
import { profiledMusicInput } from "./replicate-profile";
import { runwareMusicTask } from "./runware-profile";
import { readGeneratorSettings } from "@/lib/admin/generators/settings.server";
import { readCustomGenerators } from "@/lib/admin/generators/custom.server";

export type { MusicRequest } from "./generators";

export type MusicProviderResult =
  | { status: "processing"; taskId: string }
  | { status: "succeeded"; taskId: string; audioUrl: string; costUsd: number | null; lyrics: string | null }
  | { status: "failed"; taskId: string; error: string };

export class MusicProviderError extends Error {
  constructor(message: string, readonly confirmedRejection: boolean, readonly taskId: string | null) {
    super(message);
    this.name = "MusicProviderError";
  }
}

/** Built-in or administrator-added model behind one key; an unreadable list fails instead of looking empty. */
export async function resolveMusicModel(key: string): Promise<MusicModel | undefined> {
  return musicGenerator(key) ?? findMusicModel(key, key.startsWith("cx_") ? await readCustomGenerators() : []);
}

/** Uses ONLY saved Primary/Backup settings and Admin-approved song language. */
export async function musicProviderOrder(request: MusicRequest): Promise<string[]> {
  const settings = await readGeneratorSettings(); // fail closed, not fallback defaults
  const config = settings.functions["shared_music.composition"];
  if (!config) return [];
  const custom = [config.primary, config.backup].some((key) => key?.startsWith("cx_")) ? await readCustomGenerators() : [];
  const eligible = (key: string | null): key is string => {
    if (!key) return false;
    const generator = findMusicModel(key, custom);
    const entry = settings.generators[key];
    // An added model is enabled only by its own explicit activation and never while archived or removed.
    if (!generator || entry?.enabled !== true || (generator.profile && (entry.archived || entry.removed))) return false;
    if (!musicModelAccepts(generator, request)) return false;
    if (request.kind === "vocal" && !entry.songLanguages?.includes(request.language)) return false;
    // The model's own published limits (lyrics, lengths) must cover this request.
    if (generator.profile && !profiledRequest(generator, request, "00000000-0000-4000-8000-000000000000").ok) return false;
    return true;
  };
  // No load balancing and no parallel primary/backup music requests.
  return [...new Set([config.primary, ...(config.autoFailover ? [config.backup] : [])].filter(eligible))];
}

/** The provider request of an added model, built only from its stored profile. */
function profiledRequest(model: MusicModel, request: MusicRequest, taskId: string) {
  const profile = model.profile;
  if (!profile) return { ok: false as const, code: "unknown_music_model" };
  if (profile.kind === "runware_music") {
    const built = runwareMusicTask(profile, model.model, request, taskId);
    return built.ok ? { ok: true as const, provider: "Runware" as const, body: [built.task] as unknown } : built;
  }
  const built = profiledMusicInput(profile, request);
  return built.ok ? { ok: true as const, provider: "Replicate" as const, body: { version: profile.version, input: built.input } as unknown } : built;
}

function modelFor(key: MusicGeneratorKey) {
  const generator = musicGenerator(key);
  if (!generator) throw new MusicProviderError("unknown_music_model", true, null);
  return generator;
}

function promptFor(request: MusicRequest): string {
  const instruction = request.kind === "instrumental" ? "Instrumental only. No vocals." : `Song language: ${request.language}.`;
  return `${instruction}\n${request.prompt.trim()}`;
}

/** Separate provider schemas: no fictional duration or language fields. */
export function musicProviderPayload(key: MusicGeneratorKey, request: MusicRequest, taskId: string): unknown {
  const generator = modelFor(key);
  const prompt = promptFor(request);
  if (!request.prompt.trim() || request.prompt.length > 1800 || request.lyrics.length > 3500) {
    throw new MusicProviderError("invalid_music_request", true, taskId);
  }
  if (request.kind === "instrumental" && !generator.instrumental) {
    throw new MusicProviderError("instrumental_not_supported", true, taskId);
  }
  if (generator.provider === "Replicate") {
    if (key === "music_rp_minimax25") {
      if (!request.lyrics.trim()) throw new MusicProviderError("lyrics_required", true, taskId);
      return { input: { prompt, lyrics: request.lyrics, audio_format: "mp3", sample_rate: 44100, bitrate: 256000 } };
    }
    return { input: {
      prompt, output_format: "mp3", sample_rate: 44100, bitrate: 256000,
      is_instrumental: request.kind === "instrumental",
      ...(request.kind === "vocal" ? { lyrics: request.lyrics, lyrics_optimizer: !request.lyrics.trim() } : {}),
    } };
  }
  const common = { taskType: "audioInference", taskUUID: taskId, model: generator.model, outputType: "URL", outputFormat: "MP3", deliveryMethod: "async", numberResults: 1, includeCost: true };
  if (key === "music_rw_lyria3pro") {
    if (request.kind === "vocal" && !(generator.officialLanguages as readonly string[]).includes(request.language)) {
      throw new MusicProviderError("song_language_not_supported", true, taskId);
    }
    return [{ ...common, positivePrompt: `${prompt}${request.kind === "vocal" && request.lyrics ? `\nLyrics:\n${request.lyrics}` : ""}` }];
  }
  return [{ ...common, positivePrompt: prompt, settings: request.kind === "instrumental"
    ? { instrumental: true }
    : { instrumental: false, ...(request.lyrics.trim() ? { lyrics: request.lyrics } : { lyricsOptimizer: true }) },
  }];
}

function credentials(provider: "Replicate" | "Runware") {
  const token = provider === "Replicate" ? process.env["REPLICATE_API_TOKEN"] : process.env["RUNWARE_API_KEY"];
  if (!token) throw new MusicProviderError("music_provider_not_configured", true, null);
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
}

async function requestJson(url: string, headers: Record<string, string>, taskId: string | null, body?: unknown, submission = false) {
  let response: Response;
  try {
    response = await fetch(url, { headers, method: body === undefined ? "GET" : "POST", ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(25000) });
  } catch {
    throw new MusicProviderError("music_provider_outcome_uncertain", false, taskId);
  }
  if (!response.ok) {
    const detail = await response.text();
    console.error(`Music provider failed [${response.status}]: ${detail.slice(0, 1000)}`);
    // 5xx/timeouts/rate limits cannot prove that submission was never accepted.
    const confirmed = submission && response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429;
    throw new MusicProviderError(`music_provider_http_${response.status}`, confirmed, taskId);
  }
  try { return await response.json() as Record<string, unknown>; }
  catch { throw new MusicProviderError("music_provider_invalid_response", false, taskId); }
}

function parseReplicate(row: Record<string, unknown>): MusicProviderResult {
  const id = row["id"];
  if (typeof id !== "string") throw new MusicProviderError("music_provider_outcome_uncertain", false, null);
  if (row["status"] === "failed" || row["status"] === "canceled") return { status: "failed", taskId: id, error: String(row["error"] ?? row["status"]).slice(0, 300) };
  if (row["status"] !== "succeeded") return { status: "processing", taskId: id };
  // A model may answer with one address or a list of addresses; the first file is the track.
  const output = Array.isArray(row["output"]) ? row["output"][0] : row["output"];
  if (typeof output !== "string" || !output.startsWith("https://")) throw new MusicProviderError("music_result_unavailable", false, id);
  // Runtime metrics are not provider billing. Never invent a cost from latency.
  return { status: "succeeded", taskId: id, audioUrl: output, costUsd: null, lyrics: null };
}

function parseRunware(body: Record<string, unknown>, taskId: string): MusicProviderResult {
  const rows = Array.isArray(body["data"]) ? body["data"] as Record<string, unknown>[] : [];
  const row = rows.find((item) => item["taskUUID"] === taskId);
  if (!row) {
    // Missing/unknown task is NOT evidence that a paid request failed.
    if (Array.isArray(body["errors"]) && body["errors"].length) {
      console.error("Music Runware response errors", body["errors"]);
      throw new MusicProviderError("music_provider_outcome_uncertain", false, taskId);
    }
    return { status: "processing", taskId };
  }
  if (row["status"] === "failed") return { status: "failed", taskId, error: String(row["message"] ?? "generation_failed").slice(0, 300) };
  const url = row["audioURL"];
  if (typeof url !== "string" || !url.startsWith("https://")) return { status: "processing", taskId };
  const outputs = row["outputs"] as Record<string, unknown> | undefined;
  return { status: "succeeded", taskId, audioUrl: url, costUsd: typeof row["cost"] === "number" && Number.isFinite(row["cost"]) ? row["cost"] : null, lyrics: typeof outputs?.["lyrics"] === "string" ? outputs["lyrics"] : null };
}

/**
 * Request body of an added model: for Replicate its exact validated version and
 * mapped inputs, for Runware one audio task with the documented parts its profile names.
 */
export function profiledMusicPayload(model: MusicModel, request: MusicRequest, taskId: string) {
  if (!model.profile) throw new MusicProviderError("unknown_music_model", true, taskId);
  if (!request.prompt.trim() || request.prompt.length > 1800 || request.lyrics.length > 3500) {
    throw new MusicProviderError("invalid_music_request", true, taskId);
  }
  const built = profiledRequest(model, request, taskId);
  if (!built.ok) throw new MusicProviderError(built.code, true, taskId);
  return { provider: built.provider, body: built.body };
}

/** Call exactly once after the durable attempt has been claimed. */
export async function submitMusic(model: MusicModel, input: MusicRequest, persistedTaskId: string): Promise<MusicProviderResult> {
  if (!/^[0-9a-f-]{36}$/i.test(persistedTaskId)) throw new MusicProviderError("music_task_id_required", true, null);
  if (model.profile) {
    // An added model always runs the configuration its mapping was validated for.
    const sent = profiledMusicPayload(model, input, persistedTaskId);
    return sent.provider === "Runware"
      ? parseRunware(await requestJson("https://api.runware.ai/v1", credentials("Runware"), persistedTaskId, sent.body, true), persistedTaskId)
      : parseReplicate(await requestJson("https://api.replicate.com/v1/predictions", credentials("Replicate"), null, sent.body, true));
  }
  const key = model.key as MusicGeneratorKey;
  const generator = modelFor(key);
  const headers = credentials(generator.provider);
  const body = musicProviderPayload(key, input, persistedTaskId);
  if (generator.provider === "Replicate") {
    return parseReplicate(await requestJson(`https://api.replicate.com/v1/models/${generator.model}/predictions`, headers, null, body, true));
  }
  return parseRunware(await requestJson("https://api.runware.ai/v1", headers, persistedTaskId, body, true), persistedTaskId);
}

/**
 * Status read only; never generates, falls back or refunds. It needs only the
 * provider and task recorded with the attempt, so a model that was changed,
 * switched off or retired afterwards never blocks an attempt already sent.
 */
export async function pollMusic(provider: string, taskId: string): Promise<MusicProviderResult> {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(taskId)) throw new MusicProviderError("invalid_music_task", true, null);
  if (provider !== "Replicate" && provider !== "Runware") throw new MusicProviderError("unknown_music_model", true, taskId);
  const headers = credentials(provider);
  return provider === "Replicate"
    ? parseReplicate(await requestJson(`https://api.replicate.com/v1/predictions/${taskId}`, headers, taskId))
    : parseRunware(await requestJson("https://api.runware.ai/v1", headers, taskId, [{ taskType: "getResponse", taskUUID: taskId }]), taskId);
}
