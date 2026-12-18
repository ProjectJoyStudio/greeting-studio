// Runs due background marking jobs (order 30.1). Nothing calls this on a schedule: the callback
// at /api/public/content-marking-jobs refuses every request while scheduling is switched off,
// and the database hands out no job unless processing AND scheduling are on.
// One job = one finished file. A job is marked through the same single path as a release
// (runMarking), so a file is never marked twice and no engine runs outside processMarking.
// Order 30.2: backlog jobs are handed out only inside an approved batch (the database decides);
// a job that cannot be completed ends as "failed" with its reason, never silently cancelled;
// what an attempt cost is reported with the job, so an approved batch stops at its cost limit.
// Order 30.3: the database decides which jobs are historical from the content's stored generation
// records, takes customers' requests first, then new content, then approved historical batches,
// and says for each job whether engines that charge may be used.
import { claimMarkingJobs, finishMarkingJob, type ClaimedJob, type JobOutcome } from "./jobs.server";
import { establishProvenance, recoverDesignProvenance, runMarking } from "./products.server";
import { readMarkingPolicy } from "./policy.server";
import { checkRelease, readMarkingSettings, readRecordCost, recoverProvenance, recoverProvenanceBacklog } from "./records.server";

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

interface JobResult { outcome: JobOutcome; note: string; cost?: { amount: number; currency: string } | null }

async function runJob(job: ClaimedJob, recordingSince: string | null): Promise<JobResult> {
  const item = { key: job.key, file: job.file, use: job.usage };
  const ref = `${job.usage === "component" ? "component:" : ""}${job.file.bucket}:${job.file.path}`.slice(0, 500);
  // An origin record that could not be written is recorded again before anything is decided.
  const recovery = await recoverProvenance(job.key);
  if (recovery.pending > 0) return { outcome: "retry", note: "provenance_recording_failed" };
  // A historical file is marked with engines that charge only inside a batch approved for that.
  // The saved rules and icon appearance, read now for this job.
  const policy = await readMarkingPolicy();
  const options = { allowPaid: job.paidAllowed, policy };
  let run = await runMarking(item, options);
  if (run === "no_provenance") {
    // No origin record: before the job ends as "nothing to mark", the product's own generation
    // record is asked. A generator's work whose records were lost is recorded again, or waits.
    const established = await establishProvenance(job.key, recordingSince);
    if (established === "unresolved") return { outcome: "retry", note: "provenance_unresolved" };
    if (established === "nothing") return { outcome: "done", note: "no_provenance" };
    run = await runMarking(item, options);
    if (run === "no_provenance") return { outcome: "retry", note: "provenance_unresolved" };
  }
  // The file itself is gone: there is nothing left to mark.
  if (run === "source_missing") return { outcome: "cancelled", note: "source_missing" };
  // A required marking that cannot be made is a failure on record; the release check keeps holding the file.
  if (run === "not_markable") return { outcome: "failed", note: "not_in_r2" };
  if (run === "storage_unavailable") return { outcome: "retry", note: "storage_unavailable" };
  // An outside operation without a clear answer is not repeated by the schedule: the job ends as
  // failed with that reason and waits for an administrator's retry.
  if (run === "uncertain") return { outcome: "failed", note: "uncertain_external_outcome" };
  const check = await checkRelease(job.key, ref, null, policy);
  const cost = run === "processed" && check.recordId ? await readRecordCost(check.recordId).catch(() => null) : null;
  if (check.complete) return { outcome: "done", note: check.reason, cost };
  if (check.reason === "needs_review") return { outcome: "failed", note: "needs_review", cost };
  // The record's own attempts are used up: another job attempt could not change anything.
  if (run === "exhausted") return { outcome: "failed", note: `record_exhausted:${check.reason}`, cost };
  return { outcome: "retry", note: check.reason, cost };
}

export async function runMarkingJobs(options: { limit?: number; budgetMs?: number } = {}): Promise<JobRunSummary> {
  const summary: JobRunSummary = { state: "off", taken: 0, done: 0, retried: 0, stopped: 0, recoveredRecords: 0 };
  const settings = await readMarkingSettings();
  if (!settings.processingEnabled || !settings.schedulingEnabled) return summary;
  summary.state = "ran";
  const started = Date.now();
  const budget = options.budgetMs ?? 20_000;
  summary.recoveredRecords = (await recoverProvenanceBacklog(10)).recovered;
  // Design material whose generation the product records prove but the history lacks (order 30.3).
  try {
    summary.recoveredRecords += (await recoverDesignProvenance(10)).recorded;
  } catch (error) {
    console.error("Content marking: design origins could not be checked.", error instanceof Error ? error.message : "error");
  }
  // One job at a time: each is claimed only when there is time left to work on it.
  for (let i = 0; i < (options.limit ?? 3) && Date.now() - started < budget; i++) {
    const [job] = await claimMarkingJobs(1);
    if (!job) break;
    summary.taken++;
    let result: JobResult;
    try {
      result = await runJob(job, settings.recordingSince);
    } catch (error) {
      result = { outcome: "retry", note: error instanceof Error ? error.message : "error" };
    }
    const final = await finishMarkingJob(job, result.outcome, result.note, jobRetrySeconds(job.attempts), result.cost ?? null);
    if (final === "done") summary.done++;
    else if (final === "queued") summary.retried++;
    else summary.stopped++;
  }
  return summary;
}
