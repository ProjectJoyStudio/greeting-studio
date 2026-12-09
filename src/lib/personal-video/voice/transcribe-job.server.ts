// Server-only: listening to a short voice sample as a job of the shared
// generation queue.
//
// The recording itself never enters a queue row: it is kept as a private,
// short-lived working file and the job holds only its reference. The file is
// removed as soon as the job has an outcome or is withdrawn.
import type { JobOutcome, JobRun, JobView } from "@/lib/generation-queue/queue.server";
import { isQueueSignal } from "@/lib/admin/generators/failover";

export const TRANSCRIPTION_FUNCTION = "personal_video.transcription";
const BUCKET = "generated-audio";

const EXTENSIONS: Record<string, string> = {
  "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "mp4", "audio/mpeg": "mp3",
  "audio/mp3": "mp3", "audio/wav": "wav", "audio/x-wav": "wav", "audio/wave": "wav",
};

interface SampleRef {
  bucket: string;
  path: string;
  mimeType: string;
  language: string | null;
}

export interface HeardSample {
  text: string | null;
  /** Set when every listening engine was busy: the check is stored and waits. */
  queued?: { jobId: string };
}

async function storage() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin.storage.from(BUCKET);
}

const ownPath = (ownerId: string, path: unknown): path is string =>
  typeof path === "string" && path.startsWith(`${ownerId}/listening/`) && !path.includes("..");

async function removeSample(ownerId: string, path: unknown): Promise<void> {
  if (!ownPath(ownerId, path)) return;
  try {
    await (await storage()).remove([path]);
  } catch {
    /* a leftover working file holds nothing the job still needs */
  }
}

const answerOf = (view: JobView): HeardSample => {
  if (view.status === "waiting" || view.status === "submitting") return { text: null, queued: { jobId: view.jobId } };
  const text = (view.result as { text?: unknown } | null)?.text;
  return { text: typeof text === "string" && text ? text : null };
};

/** Listens to one sample now, or stores the check when every engine is busy. */
export async function hearSample(
  userId: string,
  sample: { base64: string; mimeType: string; language?: string | null | undefined; attemptId: string },
): Promise<HeardSample> {
  const { transcribeSample } = await import("./transcribe.server");
  const direct = async (): Promise<HeardSample> => ({
    text: await transcribeSample({ base64: sample.base64, mimeType: sample.mimeType, language: sample.language ?? null }).catch(() => null),
  });
  const type = (sample.mimeType || "audio/webm").split(";")[0]!.toLowerCase();
  const path = `${userId}/listening/${sample.attemptId}.${EXTENSIONS[type] ?? "webm"}`;
  try {
    const bytes = new Uint8Array(Buffer.from(sample.base64, "base64"));
    const up = await (await storage()).upload(path, bytes, { contentType: type, upsert: true });
    if (up.error) return direct();
  } catch {
    // The working file could not be kept: listen within this request, as before.
    return direct();
  }
  let view: JobView;
  try {
    const { runQueuedJob } = await import("@/lib/generation-queue/queue.server");
    const input: SampleRef = { bucket: BUCKET, path, mimeType: type, language: sample.language ?? null };
    view = await runQueuedJob({
      functionId: TRANSCRIPTION_FUNCTION, ownerId: userId, product: "pvg", attemptId: sample.attemptId, input,
    });
  } catch {
    await removeSample(userId, path);
    return direct();
  }
  const answer = answerOf(view);
  // An outcome exists: the working copy of the recording is no longer needed.
  if (!answer.queued) await removeSample(userId, path);
  return answer;
}

export async function transcriptionJob(run: JobRun): Promise<JobOutcome> {
  const ref = run.input as SampleRef;
  if (ref.bucket !== BUCKET || !ownPath(run.ownerId, ref.path)) return { status: "failed", code: "sample_unavailable" };
  try {
    const file = await (await storage()).download(ref.path);
    if (file.error || !file.data) return { status: "failed", code: "sample_unavailable" };
    const base64 = Buffer.from(await file.data.arrayBuffer()).toString("base64");
    const { transcribeSample } = await import("./transcribe.server");
    const text = await transcribeSample({ base64, mimeType: ref.mimeType, language: ref.language });
    await removeSample(run.ownerId, ref.path);
    return { status: "completed", result: { text: text ?? null } };
  } catch (err) {
    // Still waiting for a listening engine: the sample is kept for the next run.
    if (isQueueSignal(err)) throw err;
    await removeSample(run.ownerId, ref.path);
    return { status: "failed", code: "listening_failed" };
  }
}

/** What a stored listening check heard, once it has an outcome. */
export async function heardText(userId: string, jobId: string): Promise<{ settled: boolean; text: string | null }> {
  const { jobRecordForOwner } = await import("@/lib/generation-queue/queue.server");
  const record = await jobRecordForOwner(userId, jobId);
  if (!record || record.functionId !== TRANSCRIPTION_FUNCTION) return { settled: true, text: null };
  if (record.status === "waiting" || record.status === "submitting") return { settled: false, text: null };
  const text = (record.result as { text?: unknown } | null)?.text;
  return { settled: true, text: typeof text === "string" && text ? text : null };
}

/**
 * The person no longer waits for this check: a job nobody is running is
 * withdrawn and its recording removed. A job already being listened to ends
 * on its own and removes its recording itself.
 */
export async function dropSampleCheck(userId: string, jobId: string): Promise<{ dropped: boolean }> {
  const { jobRecordForOwner, cancelWaitingJob } = await import("@/lib/generation-queue/queue.server");
  const record = await jobRecordForOwner(userId, jobId);
  if (!record || record.functionId !== TRANSCRIPTION_FUNCTION) return { dropped: false };
  if (!(await cancelWaitingJob(userId, jobId))) return { dropped: false };
  await removeSample(userId, (record.input as SampleRef | null)?.path);
  return { dropped: true };
}
