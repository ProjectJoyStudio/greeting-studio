// Server-only: listening to a short voice sample as a job of the shared
// generation queue.
//
// Every check has its own durable record (pvg_listening_attempts): whose it
// is, which order, language and sentence it belongs to, what was heard, and
// what became of the temporary recording. The recording itself never enters a
// queue row: it is a private working file, and the record is written before
// the file so no recording exists without one. The file is removed only after
// the check has an outcome and the heard text is stored; a removal that
// storage does not confirm stays recorded and is tried again by the sweep.
import type { JobOutcome, JobRun, JobStatus } from "@/lib/generation-queue/queue.server";
import { isQueueSignal } from "@/lib/admin/generators/failover";
import type { HeardSample, ListeningCheck, ListeningStatus } from "./listening";

export const TRANSCRIPTION_FUNCTION = "personal_video.transcription";
const BUCKET = "generated-audio";
const TABLE = "pvg_listening_attempts";
/** A request that stores a recording creates its job within seconds; after this it cannot still be running. */
const NO_REQUEST_AFTER_MS = 60 * 60 * 1000;
const MAX_REMOVAL_ATTEMPTS = 25;

const EXTENSIONS: Record<string, string> = {
  "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "mp4", "audio/mpeg": "mp3",
  "audio/mp3": "mp3", "audio/wav": "wav", "audio/x-wav": "wav", "audio/wave": "wav",
};

type StoredStatus = ListeningStatus | "stored";

interface SampleRef {
  bucket: string;
  path: string;
  mimeType: string;
  language: string | null;
  attemptId?: string;
}

interface AttemptRow {
  id: string;
  owner_id: string;
  project_id: string | null;
  prompt_key: string;
  language: string | null;
  job_id: string | null;
  status: StoredStatus;
  heard_text: string | null;
  sample_bucket: string | null;
  sample_path: string | null;
  sample_state: "none" | "kept" | "removal_pending" | "removed";
  removal_attempts: number;
  created_at: string;
}

const COLUMNS =
  "id, owner_id, project_id, prompt_key, language, job_id, status, heard_text, sample_bucket, sample_path, sample_state, removal_attempts, created_at";
const OPEN: StoredStatus[] = ["stored", "waiting", "processing"];
const isOpen = (status: StoredStatus) => OPEN.includes(status);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Loose = {
  from: (table: string) => any;
  rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
  storage: { from: (bucket: string) => any };
};

async function admin(): Promise<Loose> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as Loose;
}

const ownPath = (ownerId: string, path: unknown): path is string =>
  typeof path === "string" && path.startsWith(`${ownerId}/listening/`) && !path.includes("..");

const now = () => new Date().toISOString();

const statusOfJob = (status: JobStatus, text: string | null): StoredStatus =>
  status === "waiting" ? "waiting"
    : status === "submitting" ? "processing"
      : status === "completed" ? (text ? "completed" : "unavailable")
        : status === "cancelled" ? "cancelled"
          : status === "needs_review" ? "needs_review"
            : "unavailable";

const textOf = (result: unknown): string | null => {
  const text = (result as { text?: unknown } | null)?.text;
  return typeof text === "string" && text.trim() ? text : null;
};

async function readAttempt(ownerId: string, attemptId: string): Promise<AttemptRow | null> {
  const { data } = await (await admin()).from(TABLE).select(COLUMNS).eq("id", attemptId).eq("owner_id", ownerId).maybeSingle();
  return (data as AttemptRow | null) ?? null;
}

/**
 * Removes the temporary recording of one settled check — that exact file and
 * nothing else. It counts as removed only when storage no longer lists it;
 * otherwise the removal stays recorded as pending and is tried again.
 */
async function releaseSample(row: AttemptRow): Promise<AttemptRow> {
  if (row.sample_state !== "kept" && row.sample_state !== "removal_pending") return row;
  // A repeated attempt belongs to the new cleanup: while the owner's switch is
  // off it is not made and not counted. The first release, right when the
  // check gets its outcome, is the long-standing behaviour and stays.
  if (row.sample_state === "removal_pending") {
    const { pvgNewCleanupEnabled } = await import("../cleanup-switch.server");
    if (!(await pvgNewCleanupEnabled())) return row;
  }
  const db = await admin();
  const pending = async (reason: string): Promise<AttemptRow> => {
    const patch = { sample_state: "removal_pending" as const, removal_attempts: row.removal_attempts + 1 };
    await db.from(TABLE).update({ ...patch, removal_error: reason.slice(0, 200), updated_at: now() }).eq("id", row.id);
    return { ...row, ...patch };
  };
  const path = row.sample_path;
  if (row.sample_bucket !== BUCKET || !ownPath(row.owner_id, path)) return pending("not_a_temporary_recording");
  try {
    const store = db.storage.from(BUCKET);
    const removed = await store.remove([path]);
    if (removed.error) return await pending(String(removed.error.message ?? "remove_failed"));
    const cut = path.lastIndexOf("/");
    const name = path.slice(cut + 1);
    const listed = await store.list(path.slice(0, cut), { search: name, limit: 10 });
    if (listed.error) return await pending("removal_not_confirmed");
    if (((listed.data ?? []) as Array<{ name: string }>).some((file) => file.name === name)) return await pending("still_present");
    const { error } = await db.from(TABLE)
      .update({ sample_state: "removed", sample_removed_at: now(), removal_error: null, updated_at: now() })
      .eq("id", row.id);
    return error ? row : { ...row, sample_state: "removed" };
  } catch (err) {
    return pending(err instanceof Error ? err.message : "remove_failed");
  }
}

/**
 * Writes where the check stands. A settled check is never rewritten, so a
 * late answer cannot replace a stored outcome. Once the outcome (and the
 * heard text) is stored, the temporary recording is released — except while
 * the outcome is unknown, where the recording is kept for a person to decide.
 */
async function record(row: AttemptRow, next: { status: StoredStatus; text?: string | null; jobId?: string | null }): Promise<AttemptRow> {
  const db = await admin();
  let current = row;
  if (next.jobId && next.jobId !== row.job_id) {
    await db.from(TABLE).update({ job_id: next.jobId }).eq("id", row.id);
    current = { ...current, job_id: next.jobId };
  }
  if (isOpen(row.status)) {
    const settled = !isOpen(next.status);
    const { data, error } = await db.from(TABLE)
      .update({
        status: next.status,
        ...(next.text ? { heard_text: next.text } : {}),
        ...(settled ? { settled_at: now() } : {}),
        updated_at: now(),
      })
      .eq("id", row.id).in("status", OPEN).select(COLUMNS).maybeSingle();
    // Not stored (or settled by another request meanwhile): nothing is released on a guess.
    if (error) return current;
    current = (data as AttemptRow | null) ?? (await readAttempt(row.owner_id, row.id)) ?? current;
  }
  if (!isOpen(current.status) && current.status !== "needs_review") return releaseSample(current);
  return current;
}

/** Brings one check up to date with its stored job, without ever listening again. */
async function refresh(row: AttemptRow, drive: boolean): Promise<AttemptRow> {
  if (!isOpen(row.status)) return record(row, { status: row.status });
  const { jobOfAttempt, jobForOwner, jobRecordForOwner } = await import("@/lib/generation-queue/queue.server");
  const job = await jobOfAttempt(row.owner_id, TRANSCRIPTION_FUNCTION, row.id);
  if (!job) {
    // No job was ever stored and no request can still be storing one: the check never started.
    if (Date.now() - Date.parse(row.created_at) > NO_REQUEST_AFTER_MS) return record(row, { status: "cancelled" });
    return row;
  }
  // An open page gives a waiting check its turn, exactly as for other queued work.
  if (drive && job.status === "waiting") await jobForOwner(row.owner_id, job.jobId);
  const stored = await jobRecordForOwner(row.owner_id, job.jobId);
  if (!stored) return row;
  const text = textOf(stored.result);
  return record(row, { status: statusOfJob(stored.status, text), text, jobId: job.jobId });
}

const viewOf = (row: AttemptRow): ListeningCheck => ({
  attemptId: row.id,
  status: row.status === "stored" ? "waiting" : row.status,
  text: row.status === "completed" ? row.heard_text : null,
  language: row.language,
  promptKey: row.prompt_key,
});

const answerOf = (row: AttemptRow): HeardSample => {
  const view = viewOf(row);
  return {
    text: view.text,
    attemptId: row.id,
    status: view.status,
    ...(isOpen(row.status) && row.job_id ? { queued: { jobId: row.job_id } } : {}),
  };
};

/** Listens to one sample now, or stores the check when every engine is busy. */
export async function hearSample(
  userId: string,
  sample: {
    base64: string; mimeType: string; language?: string | null | undefined; attemptId: string;
    projectId?: string | null | undefined; promptKey?: string | undefined;
  },
): Promise<HeardSample> {
  const { transcribeSample } = await import("./transcribe.server");
  const listenNow = () =>
    transcribeSample({ base64: sample.base64, mimeType: sample.mimeType, language: sample.language ?? null }).catch(() => null);
  const db = await admin();

  // A repeat of the same check (a network retry) never listens a second time.
  let row = await readAttempt(userId, sample.attemptId);
  if (row && row.status !== "stored") return answerOf(await refresh(row, true));

  const type = (sample.mimeType || "audio/webm").split(";")[0]!.toLowerCase();
  const path = `${userId}/listening/${sample.attemptId}.${EXTENSIONS[type] ?? "webm"}`;
  if (!row) {
    // The order is recorded only when it is this customer's own.
    let projectId: string | null = null;
    if (sample.projectId) {
      const { data } = await db.from("pvg_projects").select("id").eq("id", sample.projectId).eq("user_id", userId).maybeSingle();
      if (data) projectId = sample.projectId;
    }
    const promptKey = sample.promptKey ?? "";
    // A new recording of the same sentence replaces the earlier checks of it.
    let older = db.from(TABLE).update({ dismissed_at: now() })
      .eq("owner_id", userId).eq("prompt_key", promptKey).is("dismissed_at", null).neq("id", sample.attemptId);
    older = projectId ? older.eq("project_id", projectId) : older.is("project_id", null);
    await older;
    const { data, error } = await db.from(TABLE).insert({
      id: sample.attemptId, owner_id: userId, project_id: projectId, prompt_key: promptKey,
      language: sample.language ?? null, sample_bucket: BUCKET, sample_path: path, sample_state: "kept",
    }).select(COLUMNS).maybeSingle();
    row = (data as AttemptRow | null) ?? null;
    // Without a record nothing is stored: the sample is listened to within this request, as before.
    if (error || !row) return { text: await listenNow() };
  }

  /** Listening within this request; the outcome is recorded like any other. */
  const direct = async (current: AttemptRow): Promise<HeardSample> => {
    const text = await listenNow();
    return answerOf(await record(current, { status: text ? "completed" : "unavailable", text }));
  };

  try {
    const bytes = new Uint8Array(Buffer.from(sample.base64, "base64"));
    const up = await db.storage.from(BUCKET).upload(path, bytes, { contentType: type, upsert: true });
    if (up.error) throw new Error("upload_failed");
  } catch {
    return direct(row);
  }

  const { runQueuedJob, jobOfAttempt } = await import("@/lib/generation-queue/queue.server");
  try {
    const input: SampleRef = { bucket: BUCKET, path, mimeType: type, language: sample.language ?? null, attemptId: row.id };
    const view = await runQueuedJob({
      functionId: TRANSCRIPTION_FUNCTION, ownerId: userId, product: "pvg", subject: row.project_id,
      attemptId: row.id, input,
    });
    const text = textOf(view.result);
    const fresh = (await readAttempt(userId, row.id)) ?? row;
    return answerOf(await record(fresh, { status: statusOfJob(view.status, text), text, jobId: view.jobId }));
  } catch {
    // A stored job answers for this check; only when none exists is the sample listened to here.
    const job = await jobOfAttempt(userId, TRANSCRIPTION_FUNCTION, row.id).catch(() => null);
    const fresh = (await readAttempt(userId, row.id)) ?? row;
    if (job) return answerOf(await refresh(fresh, false));
    return direct(fresh);
  }
}

export async function transcriptionJob(run: JobRun): Promise<JobOutcome> {
  const ref = run.input as SampleRef;
  if (ref.bucket !== BUCKET || !ownPath(run.ownerId, ref.path)) return { status: "failed", code: "sample_unavailable" };
  const stem = ref.path.slice(ref.path.lastIndexOf("/") + 1).split(".")[0] ?? "";
  const attemptId = ref.attemptId ?? stem;
  const db = await admin();
  let row = UUID.test(attemptId) ? await readAttempt(run.ownerId, attemptId) : null;
  // The person withdrew this check: nothing is listened to.
  if (row && row.status === "cancelled") return { status: "failed", code: "cancelled" };
  /** Checks stored before these records existed: their file is simply removed. */
  const removeUnrecorded = async () => {
    if (!row) await db.storage.from(BUCKET).remove([ref.path]).then(undefined, () => undefined);
  };
  try {
    if (row) row = await record(row, { status: "processing", jobId: run.jobId });
    const file = await db.storage.from(BUCKET).download(ref.path);
    if (file.error || !file.data) {
      if (row) await record(row, { status: "unavailable" });
      return { status: "failed", code: "sample_unavailable" };
    }
    const base64 = Buffer.from(await (file.data as Blob).arrayBuffer()).toString("base64");
    const { transcribeSample } = await import("./transcribe.server");
    const text = (await transcribeSample({ base64, mimeType: ref.mimeType, language: ref.language })) ?? null;
    // The heard text is stored first; only then is the recording released.
    if (row) await record(row, { status: text ? "completed" : "unavailable", text });
    await removeUnrecorded();
    return { status: "completed", result: { text } };
  } catch (err) {
    // Still waiting for a listening engine: the sample is kept for the next run.
    if (isQueueSignal(err)) {
      if (row && row.status === "processing") {
        await db.from(TABLE).update({ status: "waiting", updated_at: now() }).eq("id", row.id).eq("status", "processing");
      }
      throw err;
    }
    if (row) await record(row, { status: "unavailable" });
    await removeUnrecorded();
    return { status: "failed", code: "listening_failed" };
  }
}

/**
 * The check the customer's screen should show: one named check, or the newest
 * one of this order and sentence that has not been shown yet. Older checks of
 * the same sentence were replaced when the newer recording was made.
 */
export async function listeningCheck(
  userId: string,
  query: { attemptId: string } | { projectId: string | null; promptKey: string },
): Promise<ListeningCheck | null> {
  let row: AttemptRow | null;
  if ("attemptId" in query) {
    row = await readAttempt(userId, query.attemptId);
  } else {
    let find = (await admin()).from(TABLE).select(COLUMNS)
      .eq("owner_id", userId).eq("prompt_key", query.promptKey).is("dismissed_at", null);
    find = query.projectId ? find.eq("project_id", query.projectId) : find.is("project_id", null);
    const { data } = await find.order("created_at", { ascending: false }).limit(1).maybeSingle();
    row = (data as AttemptRow | null) ?? null;
  }
  return row ? viewOf(await refresh(row, true)) : null;
}

/** The customer's screen has shown this check's outcome: it is not offered again. */
export async function acknowledgeCheck(userId: string, attemptId: string): Promise<void> {
  await (await admin()).from(TABLE).update({ dismissed_at: now() })
    .eq("id", attemptId).eq("owner_id", userId).is("dismissed_at", null);
}

/**
 * The person no longer waits for this check: a job nobody is running is
 * withdrawn and, once that is confirmed, its recording is removed. A check
 * already being listened to ends on its own and keeps its outcome.
 */
export async function dropSampleCheck(userId: string, attemptId: string): Promise<{ dropped: boolean }> {
  const row = await readAttempt(userId, attemptId);
  if (!row || !isOpen(row.status)) return { dropped: false };
  const { jobOfAttempt, cancelWaitingJob } = await import("@/lib/generation-queue/queue.server");
  const job = await jobOfAttempt(userId, TRANSCRIPTION_FUNCTION, attemptId);
  if (job) {
    if (!(await cancelWaitingJob(userId, job.jobId))) return { dropped: false };
  } else if (row.status !== "stored") {
    return { dropped: false };
  }
  const ended = await record(row, { status: "cancelled" });
  if (ended.status !== "cancelled") return { dropped: false };
  await acknowledgeCheck(userId, attemptId);
  return { dropped: true };
}

export interface ListeningSweep { checked: number; removed: number; pending: number; adopted: number; paused?: true }

/**
 * Finishes what a closed page, a crash or a storage error left behind:
 * settled checks whose recording is still stored, and recordings no check and
 * no open job refers to. A recording of a check that still waits, is being
 * listened to or has an unknown outcome is never touched, however old it is.
 * While the owner's switch for the new cleanup is off the sweep does nothing:
 * no record is read, changed or adopted and no recording is removed.
 */
export async function sweepListeningSamples(limit = 10): Promise<ListeningSweep> {
  const { pvgNewCleanupEnabled } = await import("../cleanup-switch.server");
  if (!(await pvgNewCleanupEnabled())) return { checked: 0, removed: 0, pending: 0, adopted: 0, paused: true };
  const db = await admin();
  const pass: ListeningSweep = { checked: 0, removed: 0, pending: 0, adopted: 0 };
  const tally = (row: AttemptRow) => {
    if (row.sample_state === "removed") pass.removed += 1;
    else if (row.sample_state === "removal_pending") pass.pending += 1;
  };
  const { data } = await db.from(TABLE).select(COLUMNS)
    .in("sample_state", ["kept", "removal_pending"]).lt("removal_attempts", MAX_REMOVAL_ATTEMPTS)
    .order("updated_at", { ascending: true }).limit(limit);
  for (const row of (data ?? []) as AttemptRow[]) {
    pass.checked += 1;
    try {
      const after = await refresh(row, false);
      tally(after);
      // Looked at: the next pass starts with the checks it has not seen yet.
      if (after.sample_state === "kept") await db.from(TABLE).update({ updated_at: now() }).eq("id", row.id);
    } catch (err) {
      console.error(`Listening check ${row.id} could not be brought up to date in this sweep.`, err);
    }
  }
  // Recordings without any record (left by an interrupted request or an earlier version).
  const { data: orphans, error } = await db.rpc("pvg_orphan_listening_files", { p_limit: limit });
  if (error) return pass;
  for (const file of (Array.isArray(orphans) ? orphans : []) as Array<{ path: string; owner_id: string; attempt_id: string }>) {
    if (!ownPath(file.owner_id, file.path)) continue;
    const { data: adopted, error: failed } = await db.from(TABLE).insert({
      id: file.attempt_id, owner_id: file.owner_id, status: "cancelled", settled_at: now(), dismissed_at: now(),
      sample_bucket: BUCKET, sample_path: file.path, sample_state: "removal_pending",
    }).select(COLUMNS).maybeSingle();
    if (failed || !adopted) continue;
    pass.adopted += 1;
    tally(await releaseSample(adopted as AttemptRow));
  }
  return pass;
}
