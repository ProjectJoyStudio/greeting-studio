// Server-only home of "My Voices". Everything here belongs to exactly one
// person: nobody else can ever read, rename, hear or remove their voices.
//
// A profile is cloned once from 1-2 short enrollment samples and afterwards
// speaks any greeting text through fresh TTS. The enrollment sample itself is
// kept only for reference and is never played back as greeting audio.

import { voiceSample } from "./catalog";
import { getVoiceEngine, DEFAULT_VOICE_PROVIDER } from "./providers.server";
import type { PersonalVoice, PersonalVoiceScope } from "./personal-voices";

const VOICE_BUCKET = "voice-samples";
const SIGNED_TTL = 60 * 60 * 12;
const MAX_SAMPLES = 2;

type Admin = Awaited<typeof import("@/integrations/supabase/client.server")>["supabaseAdmin"];

async function admin(): Promise<Admin> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as Admin;
}

/** Bucket marker of a file kept in R2 (primary) with an automatic B2 copy. */
const R2 = "r2";

async function signed(bucket: string | null, path: string | null): Promise<string | null> {
  if (!bucket || !path) return null;
  if (bucket === R2) {
    const { storageFor } = await import("@/lib/storage/registry.server");
    return (await storageFor("primary")?.signedReadUrl(path, SIGNED_TTL)) ?? null;
  }
  const db = await admin();
  const res = await db.storage.from(bucket).createSignedUrl(path, SIGNED_TTL);
  return res.data?.signedUrl ?? null;
}

interface StoredSample {
  bucket: string;
  path: string;
  mime: string;
  seconds: number;
  textId: string;
  /** Studio-readable rendition (WAV) prepared from the original recording. */
  renditionBucket?: string;
  renditionPath?: string;
  renditionMime?: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function samplesOf(row: Record<string, any>): StoredSample[] {
  return Array.isArray(row["samples"]) ? (row["samples"] as StoredSample[]) : [];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function toVoice(row: Record<string, any>): Promise<PersonalVoice> {
  const [sourceUrl, processedUrl, previewUrl] = await Promise.all([
    signed(row["source_bucket"], row["source_path"]),
    signed(row["processed_bucket"], row["processed_path"]),
    signed(row["preview_bucket"], row["preview_path"]),
  ]);
  return {
    id: row["id"],
    displayName: row["display_name"] ?? "",
    scope: row["scope"] === "project" ? "project" : "library",
    projectId: row["project_id"] ?? null,
    language: row["language"] ?? "en",
    durationSeconds: Number(row["duration_seconds"] ?? 0),
    sourceUrl,
    processedUrl,
    providerVoiceId: row["provider_voice_id"] ?? null,
    sampleCount: Number(row["sample_count"] ?? samplesOf(row).length ?? 0),
    previewUrl,
    processingStatus: row["processing_status"] ?? "pending",
    processingError: row["processing_error"] ?? null,
    consentConfirmed: Boolean(row["consent_confirmed"]),
    createdAt: row["created_at"],
    updatedAt: row["updated_at"],
  };
}

/** The permanent library of one person, newest first. */
export async function listLibraryVoices(userId: string): Promise<PersonalVoice[]> {
  const db = await admin();
  const { data } = await db
    .from("pvg_personal_voices")
    .select("*")
    .eq("user_id", userId)
    .eq("scope", "library")
    .order("created_at", { ascending: false });
  if (!Array.isArray(data)) return [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return Promise.all((data as Record<string, any>[]).map(toVoice));
}

/**
 * Everything one project may choose from: the permanent library of the person
 * and the profiles kept inside this project only.
 */
export async function listProjectVoices(
  userId: string,
  projectId: string,
): Promise<PersonalVoice[]> {
  const db = await admin();
  const { data } = await db
    .from("pvg_personal_voices")
    .select("*")
    .eq("user_id", userId)
    .or(`scope.eq.library,project_id.eq.${projectId}`)
    .order("created_at", { ascending: false });
  if (!Array.isArray(data)) return [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return Promise.all((data as Record<string, any>[]).map(toVoice));
}

/**
 * Writes one personal voice file to R2 users/{userId}/voices/{voiceId}/{name},
 * verifies size and SHA-256, records the placement and queues the automatic
 * B2 copy. Throws on any primary failure; never falls back to legacy storage.
 */
async function storeVoiceFile(
  userId: string,
  voiceId: string,
  name: string,
  bytes: Uint8Array,
  mimeType: string,
): Promise<{ bucket: string; path: string }> {
  const { personalVoiceKey, storeVerifiedR2 } = await import("./voice-storage.server");
  const path = personalVoiceKey(userId, voiceId, name);
  await storeVerifiedR2(path, bytes, mimeType);
  return { bucket: R2, path };
}

async function upload(
  userId: string,
  voiceId: string,
  name: string,
  base64: string,
  mimeType: string,
): Promise<{ bucket: string; path: string }> {
  const bytes = new Uint8Array(Buffer.from(base64, "base64"));
  if (bytes.byteLength === 0) throw new Error("recording_empty");
  return storeVoiceFile(userId, voiceId, name, bytes, mimeType);
}

/** Removes legacy copies only; R2 files belong to the verified cleanup stage. */
async function removeLegacy(entries: { bucket?: string | null; path?: string | null }[]): Promise<void> {
  const paths = entries
    .filter((e) => e.path && (e.bucket || VOICE_BUCKET) !== R2)
    .map((e) => e.path as string);
  if (paths.length) await (await admin()).storage.from(VOICE_BUCKET).remove(paths);
}

/**
 * Keeps the studio-readable WAV rendition of one recording next to the
 * original. The original is never touched; when no rendition was prepared the
 * sample is simply stored without one.
 */
async function storeRendition(args: {
  userId: string;
  voiceId: string;
  index: number;
  base64?: string;
  mime?: string;
}): Promise<Pick<StoredSample, "renditionBucket" | "renditionPath" | "renditionMime">> {
  if (!args.base64) return {};
  const mime = args.mime || "audio/wav";
  const stored = await upload(
    args.userId,
    args.voiceId,
    `sample${args.index + 1}-${Date.now()}-rendition.wav`,
    args.base64,
    mime,
  );
  return { renditionBucket: stored.bucket, renditionPath: stored.path, renditionMime: mime };
}

async function readOwned(userId: string, voiceId: string) {
  const db = await admin();
  const { data } = await db
    .from("pvg_personal_voices")
    .select("*")
    .eq("id", voiceId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!data) throw new Error("voice_not_found");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return data as unknown as Record<string, any>;
}

async function downloadSample(sample: StoredSample): Promise<Uint8Array> {
  if (sample.bucket === R2) {
    const { storageFor } = await import("@/lib/storage/registry.server");
    const bytes = await storageFor("primary")?.getBytes(sample.path);
    if (!bytes) throw new Error("voice_sample_missing");
    return bytes;
  }
  const db = await admin();
  const res = await db.storage.from(sample.bucket).download(sample.path);
  if (res.error || !res.data) throw new Error("voice_sample_missing");
  const buffer = await res.data.arrayBuffer();
  return new Uint8Array(buffer);
}

const extensionFor = (mime: string): string => {
  if (mime.includes("wav")) return "wav";
  if (mime.includes("mp4") || mime.includes("m4a")) return "m4a";
  if (mime.includes("ogg")) return "ogg";
  return "webm";
};

/**
 * Clones one voice profile at the studio from every stored sample of the row,
 * replacing whatever provider voice existed there before.
 */
async function cloneFromSamples(args: {
  displayName: string;
  language: string;
  samples: StoredSample[];
  previousProviderVoiceId?: string | null;
}): Promise<string> {
  const engine = getVoiceEngine(DEFAULT_VOICE_PROVIDER);
  if (!engine.cloneVoice) throw new Error("voice_clone_unsupported");
  const bytesBySample = await Promise.all(args.samples.map(downloadSample));
  const { providerVoiceId } = await engine.cloneVoice({
    name: args.displayName,
    language: args.language,
    samples: bytesBySample.map((bytes, index) => ({
      bytes,
      mimeType: args.samples[index]!.mime,
      filename: `sample-${index + 1}.${extensionFor(args.samples[index]!.mime)}`,
    })),
  });
  if (args.previousProviderVoiceId && engine.deleteClonedVoice) {
    await engine.deleteClonedVoice(args.previousProviderVoiceId).catch(() => undefined);
  }
  return providerVoiceId;
}

/** Speaks a short test phrase with the cloned profile and stores it as the preview. */
async function generateAndStorePreview(args: {
  userId: string;
  voiceId: string;
  providerVoiceId: string;
  language: string;
  text?: string;
  style?: string;
}): Promise<{ bucket: string; path: string; mime: string; text: string }> {
  const engine = getVoiceEngine(DEFAULT_VOICE_PROVIDER);
  const text = (args.text && args.text.trim()) || voiceSample(args.language);
  const { getProductionVoiceModel } = await import("@/lib/admin/voice-settings/models.server");
  const result = await engine.synthesize({
    text,
    voiceId: args.providerVoiceId,
    language: args.language,
    modelId: await getProductionVoiceModel(DEFAULT_VOICE_PROVIDER),
    style: args.style,
  });
  const stored = await storeVoiceFile(
    args.userId,
    args.voiceId,
    `preview-${Date.now()}.${result.extension}`,
    new Uint8Array(result.audio as unknown as ArrayBuffer),
    result.mimeType,
  );
  return { bucket: stored.bucket, path: stored.path, mime: result.mimeType, text };
}

/**
 * Creates one reusable voice profile from 1-2 short enrollment samples: the
 * samples are uploaded, the profile is cloned at the studio, and a fresh test
 * phrase is generated as the preview. The samples themselves are never used
 * as greeting audio again.
 */
export async function createVoiceProfile(args: {
  userId: string;
  projectId: string | null;
  scope: PersonalVoiceScope;
  displayName: string;
  language: string;
  consentConfirmed: boolean;
  samples: {
    base64: string;
    mimeType: string;
    extension: string;
    durationSeconds: number;
    textId: string;
    renditionBase64?: string;
    renditionMime?: string;
  }[];
}): Promise<PersonalVoice> {
  if (!args.consentConfirmed) throw new Error("consent_required");
  if (args.displayName.trim().length < 2) throw new Error("name_required");
  if (args.scope === "project" && !args.projectId) throw new Error("project_required");
  if (args.samples.length === 0) throw new Error("voice_sample_required");
  if (args.samples.length > MAX_SAMPLES) throw new Error("voice_sample_limit");

  const db = await admin();
  const now = new Date().toISOString();

  const { data, error } = await db
    .from("pvg_personal_voices")
    .insert({
      user_id: args.userId,
      project_id: args.scope === "project" ? args.projectId : null,
      scope: args.scope,
      display_name: args.displayName.trim(),
      language: args.language,
      processing_status: "processing",
      consent_confirmed: true,
      consent_confirmed_at: now,
      samples: [],
      sample_count: 0,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  const voiceId = (data as { id: string }).id;

  try {
    const stored: StoredSample[] = [];
    for (const [index, sample] of args.samples.entries()) {
      const safe = (sample.extension || "webm").replace(/[^a-z0-9]/gi, "").slice(0, 5) || "webm";
      const file = await upload(
        args.userId,
        voiceId,
        `sample${index + 1}-${Date.now()}.${safe}`,
        sample.base64,
        sample.mimeType || "audio/webm",
      );
      stored.push({
        bucket: file.bucket,
        path: file.path,
        mime: sample.mimeType || "audio/webm",
        seconds: sample.durationSeconds,
        textId: sample.textId,
        ...(await storeRendition({
          userId: args.userId,
          voiceId,
          index,
          base64: sample.renditionBase64,
          mime: sample.renditionMime,
        })),
      });
    }

    const totalSeconds = stored.reduce((sum, sample) => sum + sample.seconds, 0);
    const providerVoiceId = await cloneFromSamples({
      displayName: args.displayName.trim(),
      language: args.language,
      samples: stored,
    });

    const preview = await generateAndStorePreview({
      userId: args.userId,
      voiceId,
      providerVoiceId,
      language: args.language,
    });

    const { error: updateError } = await db
      .from("pvg_personal_voices")
      .update({
        samples: stored as unknown as NonNullable<import("@/integrations/supabase/types").Json>,
        sample_count: stored.length,
        duration_seconds: totalSeconds,
        provider_voice_id: providerVoiceId,
        preview_bucket: preview.bucket,
        preview_path: preview.path,
        preview_mime: preview.mime,
        test_text: preview.text,
        processing_status: "ready",
        processing_error: null,
      })
      .eq("id", voiceId);
    if (updateError) throw new Error(updateError.message);
  } catch (err) {
    await db
      .from("pvg_personal_voices")
      .update({
        processing_status: "failed",
        processing_error: err instanceof Error ? err.message : "unknown_error",
      })
      .eq("id", voiceId);
    throw err;
  }

  return toVoice(await readOwned(args.userId, voiceId));
}

/**
 * Adds one more enrollment sample to an existing profile. The row is never
 * duplicated: every sample is re-cloned together and the old provider voice
 * is discarded, then the preview is spoken again with the new profile.
 */
export async function addVoiceSample(args: {
  userId: string;
  voiceId: string;
  sample: {
    base64: string;
    mimeType: string;
    extension: string;
    durationSeconds: number;
    textId: string;
    renditionBase64?: string;
    renditionMime?: string;
  };
}): Promise<PersonalVoice> {
  const db = await admin();
  const row = await readOwned(args.userId, args.voiceId);
  const existing = samplesOf(row);
  if (existing.length >= MAX_SAMPLES) throw new Error("voice_sample_limit");

  await db
    .from("pvg_personal_voices")
    .update({ processing_status: "processing", processing_error: null })
    .eq("id", args.voiceId);

  try {
    const safe = (args.sample.extension || "webm").replace(/[^a-z0-9]/gi, "").slice(0, 5) || "webm";
    const file = await upload(
      args.userId,
      args.voiceId,
      `sample${existing.length + 1}-${Date.now()}.${safe}`,
      args.sample.base64,
      args.sample.mimeType || "audio/webm",
    );
    const stored: StoredSample[] = [
      ...existing,
      {
        bucket: file.bucket,
        path: file.path,
        mime: args.sample.mimeType || "audio/webm",
        seconds: args.sample.durationSeconds,
        textId: args.sample.textId,
        ...(await storeRendition({
          userId: args.userId,
          voiceId: args.voiceId,
          index: existing.length,
          base64: args.sample.renditionBase64,
          mime: args.sample.renditionMime,
        })),
      },
    ];
    const totalSeconds = stored.reduce((sum, sample) => sum + sample.seconds, 0);

    const providerVoiceId = await cloneFromSamples({
      displayName: row["display_name"] ?? "",
      language: row["language"] ?? "en",
      samples: stored,
      previousProviderVoiceId: row["provider_voice_id"] ?? null,
    });

    const preview = await generateAndStorePreview({
      userId: args.userId,
      voiceId: args.voiceId,
      providerVoiceId,
      language: row["language"] ?? "en",
    });

    await removeLegacy([{ bucket: row["preview_bucket"], path: row["preview_path"] }]);

    const { error } = await db
      .from("pvg_personal_voices")
      .update({
        samples: stored as unknown as NonNullable<import("@/integrations/supabase/types").Json>,
        sample_count: stored.length,
        duration_seconds: totalSeconds,
        provider_voice_id: providerVoiceId,
        preview_bucket: preview.bucket,
        preview_path: preview.path,
        preview_mime: preview.mime,
        test_text: preview.text,
        processing_status: "ready",
        processing_error: null,
      })
      .eq("id", args.voiceId);
    if (error) throw new Error(error.message);
  } catch (err) {
    await db
      .from("pvg_personal_voices")
      .update({
        processing_status: "failed",
        processing_error: err instanceof Error ? err.message : "unknown_error",
      })
      .eq("id", args.voiceId);
    throw err;
  }

  return toVoice(await readOwned(args.userId, args.voiceId));
}

/** Speaks a fresh test phrase with the profile and saves it as its preview. */
export async function regeneratePreview(
  userId: string,
  voiceId: string,
  text?: string,
  style?: string,
): Promise<PersonalVoice> {
  const db = await admin();
  const row = await readOwned(userId, voiceId);
  const providerVoiceId = row["provider_voice_id"];
  if (!providerVoiceId) throw new Error("voice_not_ready");

  const preview = await generateAndStorePreview({
    userId,
    voiceId,
    providerVoiceId,
    language: row["language"] ?? "en",
    text,
    style,
  });

  await removeLegacy([{ bucket: row["preview_bucket"], path: row["preview_path"] }]);

  const { error } = await db
    .from("pvg_personal_voices")
    .update({
      preview_bucket: preview.bucket,
      preview_path: preview.path,
      preview_mime: preview.mime,
      test_text: preview.text,
    })
    .eq("id", voiceId);
  if (error) throw new Error(error.message);

  return toVoice(await readOwned(userId, voiceId));
}

/**
 * A short spoken sample of the profile speaking fresh text. It is never
 * stored and never touches the saved preview or any greeting already made.
 */
export async function previewPersonalVoice(args: {
  userId: string;
  voiceId: string;
  text?: string;
  style?: string;
}): Promise<{ audioBase64: string; mimeType: string }> {
  const row = await readOwned(args.userId, args.voiceId);
  const providerVoiceId = row["provider_voice_id"];
  if (!providerVoiceId) throw new Error("voice_not_ready");

  const engine = getVoiceEngine(DEFAULT_VOICE_PROVIDER);
  const language = row["language"] ?? "en";
  const text = (args.text && args.text.trim()) || voiceSample(language);
  const { getProductionVoiceModel } = await import("@/lib/admin/voice-settings/models.server");
  const result = await engine.synthesize({
    text,
    voiceId: providerVoiceId,
    language,
    modelId: await getProductionVoiceModel(DEFAULT_VOICE_PROVIDER),
    style: args.style,
  });
  return {
    audioBase64: Buffer.from(result.audio).toString("base64"),
    mimeType: result.mimeType,
  };
}

/**
 * The authorized enrollment recording of one personal voice, together with the
 * exact sentence that was read aloud. A studio that clones from a recording
 * instead of holding a stored profile speaks with this and nothing else.
 */
export async function personalVoiceReference(
  userId: string,
  voiceId: string,
): Promise<{ bytes: Uint8Array; mime: string; text: string } | null> {
  const row = await readOwned(userId, voiceId);
  const samples = samplesOf(row);
  const sample = samples[0];
  if (!sample) return null;
  const { enrollmentText } = await import("./enrollment");
  const language = row["language"] ?? "en";
  const spoken = enrollmentText(language, sample.textId === "sample2" ? "sample2" : "sample1");
  // Voice studios reject raw WebM/Opus as a cloning reference. Prefer the
  // compatible WAV rendition kept next to the original recording; the
  // original itself is never deleted or overwritten.
  if (sample.renditionPath) {
    const bytes = await downloadSample({
      ...sample,
      bucket: sample.renditionBucket || sample.bucket,
      path: sample.renditionPath,
    });
    if (bytes.byteLength === 0) return null;
    return { bytes, mime: sample.renditionMime || "audio/wav", text: spoken.text };
  }
  // Without a rendition only already studio-readable originals may be sent;
  // anything else fails safely instead of substituting another voice.
  const baseMime = (sample.mime || "audio/webm").split(";")[0]!.trim();
  if (!["audio/wav", "audio/x-wav", "audio/mpeg", "audio/mp3", "audio/ogg"].includes(baseMime)) {
    return null;
  }
  const bytes = await downloadSample(sample);
  if (bytes.byteLength === 0) return null;
  return { bytes, mime: baseMime, text: spoken.text };
}

/** The cloned studio voice behind one profile, ready to speak any greeting. */
export async function resolvePersonalVoice(
  userId: string,
  voiceId: string,
): Promise<{ providerVoiceId: string; name: string; provider: string; language: string }> {
  const row = await readOwned(userId, voiceId);
  const providerVoiceId = row["provider_voice_id"];
  if (!providerVoiceId) throw new Error("voice_not_ready");
  return {
    providerVoiceId,
    name: row["display_name"] ?? "",
    provider: DEFAULT_VOICE_PROVIDER,
    language: row["language"] ?? "en",
  };
}

/** A voice profile can always be given a clearer name. */
export async function renamePersonalVoice(
  userId: string,
  voiceId: string,
  displayName: string,
): Promise<PersonalVoice> {
  if (displayName.trim().length < 2) throw new Error("name_required");
  const db = await admin();
  const { error } = await db
    .from("pvg_personal_voices")
    .update({ display_name: displayName.trim() })
    .eq("id", voiceId)
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
  return toVoice(await readOwned(userId, voiceId));
}

/**
 * Removes one personal voice profile completely: its cloned studio voice, its
 * stored samples and preview, its place in the library, and every assignment
 * still waiting in an unfinished project. Greetings that were already created
 * keep their finished audio.
 */
export async function deletePersonalVoice(
  userId: string,
  voiceId: string,
): Promise<{ affectedProjects: number }> {
  const db = await admin();
  const row = await readOwned(userId, voiceId);

  const { data: people } = await db
    .from("pvg_people")
    .select("id, project_id")
    .eq("personal_voice_id", voiceId);
  const affected = new Set(
    Array.isArray(people) ? (people as { project_id: string }[]).map((p) => p.project_id) : [],
  );

  await db
    .from("pvg_people")
    .update({
      personal_voice_id: null,
      voice_source: null,
      voice_name: null,
      voice_confirmed: false,
      speaking_style: null,
    })
    .eq("personal_voice_id", voiceId);

  const providerVoiceId = row["provider_voice_id"];
  if (providerVoiceId) {
    const engine = getVoiceEngine(DEFAULT_VOICE_PROVIDER);
    if (engine.deleteClonedVoice) {
      await engine.deleteClonedVoice(providerVoiceId).catch(() => undefined);
    }
  }

  await removeLegacy([
    ...samplesOf(row).map((sample) => ({ bucket: sample.bucket, path: sample.path })),
    { bucket: row["source_bucket"], path: row["source_path"] },
    { bucket: row["processed_bucket"], path: row["processed_path"] },
    { bucket: row["preview_bucket"], path: row["preview_path"] },
  ]);

  const { error } = await db
    .from("pvg_personal_voices")
    .delete()
    .eq("id", voiceId)
    .eq("user_id", userId);
  if (error) throw new Error(error.message);

  return { affectedProjects: affected.size };
}

/**
 * Own Voice recordings of one person that still have no studio-readable WAV
 * rendition. Nothing is changed here: the list simply names the recordings the
 * browser may prepare a rendition from.
 */
export async function listRepairableSamples(
  userId: string,
): Promise<{ voiceId: string; index: number; url: string; mime: string }[]> {
  const db = await admin();
  const { data } = await db.from("pvg_personal_voices").select("*").eq("user_id", userId);
  if (!Array.isArray(data)) return [];
  const items: { voiceId: string; index: number; url: string; mime: string }[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const row of data as Record<string, any>[]) {
    const samples = samplesOf(row);
    for (const [index, sample] of samples.entries()) {
      if (sample.renditionPath) continue;
      const url = await signed(sample.bucket || VOICE_BUCKET, sample.path);
      if (!url) continue;
      items.push({ voiceId: row["id"], index, url, mime: sample.mime || "audio/webm" });
    }
  }
  return items;
}

/**
 * Keeps one prepared WAV rendition beside the original recording of the same
 * Own Voice profile. A rendition that already exists is never overwritten and
 * no new profile is ever created.
 */
export async function saveSampleRendition(args: {
  userId: string;
  voiceId: string;
  index: number;
  base64: string;
  mimeType: string;
}): Promise<{ saved: boolean }> {
  const db = await admin();
  const row = await readOwned(args.userId, args.voiceId);
  const samples = samplesOf(row);
  const sample = samples[args.index];
  if (!sample || sample.renditionPath) return { saved: false };
  if (!args.base64) return { saved: false };

  const rendition = await storeRendition({
    userId: args.userId,
    voiceId: args.voiceId,
    index: args.index,
    base64: args.base64,
    mime: args.mimeType || "audio/wav",
  });
  if (!rendition.renditionPath) return { saved: false };

  const next = samples.map((entry, i) => (i === args.index ? { ...entry, ...rendition } : entry));
  const { error } = await db
    .from("pvg_personal_voices")
    .update({ samples: next as unknown as NonNullable<import("@/integrations/supabase/types").Json> })
    .eq("id", args.voiceId)
    .eq("user_id", args.userId);
  if (error) throw new Error(error.message);
  return { saved: true };
}
