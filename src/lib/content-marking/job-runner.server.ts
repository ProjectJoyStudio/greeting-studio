// Runs due background marking jobs (order 30.1). Nothing calls this on a schedule: the callback
// at /api/public/content-marking-jobs refuses every request while scheduling is switched off,
// and the database hands out no job unless processing AND scheduling are on.
// One job = one finished file. A job is marked through the same single path as a release
// (runMarking), so a file is never marked twice and no engine runs outside processMarking.
import { claimMarkingJobs, finishMarkingJob, type ClaimedJob } from "./jobs.server";
import { runMarking } from "./products.server";
import { checkRelease, readMarkingSettings, recoverProvenance, recoverProvenanceBacklog } from "./records.server";

export interface JobRunSummary {
  // Why nothing was taken, when nothing was.
  state: "off" | "ran";
  taken: number;
  done: number;
  retried: number;
  // Cancelled, failed after the last attempt, or taken over by another run.
  stopped: number;
  recoveredRecords: number;
}

// Waiting time before the next attempt: 5 min, 20 min, 80 min, ... at most 6 hours.
export const jobRetrySeconds = (attempt: number): number => Math.min(300 * 4 ** Math.max(0, attempt - 1), 6 * 3600);

async function runJob(job: ClaimedJob): Promise<{ outcome: "done" | "cancelled" | "retry"; note: string }> {
  const item = { key: job.key, file: job.file };
  const ref = `${job.file.bucket}:${job.file.path}`.slice(0, 500);
  // An origin record that could not be written is recorded again before anything is decided.
  const recovery = await recoverProvenance(job.key);
  if (recovery.pending > 0) return { outcome: "retry", note: "provenance_recording_failed" };
  const run = await runMarking(item);
  if (run === "no_provenance") return { outcome: "done", note: "no_provenance" };
  if (run === "source_missing") return { outcome: "cancelled", note: "source_missing" };
  if (run === "not_markable") return { outcome: "cancelled", note: "not_in_r2" };
  if (run === "storage_unavailable") return { outcome: "retry", note: "storage_unavailable" };
  const check = await checkRelease(job.key, ref);
  if (check.complete) return { outcome: "done", note: check.reason };
  if (check.reason === "needs_review") return { outcome: "cancelled", note: "needs_review" };
  // The record's own attempts are used up: another job attempt could not change anything.
  if (run === "exhausted") return { outcome: "cancelled", note: `record_exhausted:${check.reason}` };
  return { outcome: "retry", note: check.reason };
}

export async function runMarkingJobs(options: { limit?: number; budgetMs?: number } = {}): Promise<JobRunSummary> {
  const summary: JobRunSummary = { state: "off", taken: 0, done: 0, retried: 0, stopped: 0, recoveredRecords: 0 };
  const settings = await readMarkingSettings();
  if (!settings.processingEnabled || !settings.schedulingEnabled) return summary;
  summary.state = "ran";
  const started = Date.now();
  const budget = options.budgetMs ?? 20_000;
  summary.recoveredRecords = (await recoverProvenanceBacklog(10)).recovered;
  // One job at a time: each is claimed only when there is time left to work on it.
  for (let i = 0; i < (options.limit ?? 3) && Date.now() - started < budget; i++) {
    const [job] = await claimMarkingJobs(1);
    if (!job) break;
    summary.taken++;
    let result: { outcome: "done" | "cancelled" | "retry"; note: string };
    try {
      result = await runJob(job);
    } catch (error) {
      result = { outcome: "retry", note: error instanceof Error ? error.message : "error" };
    }
    const final = await finishMarkingJob(job, result.outcome, result.note, jobRetrySeconds(job.attempts));
    if (final === "done") summary.done++;
    else if (final === "queued") summary.retried++;
    else summary.stopped++;
  }
  return summary;
}
