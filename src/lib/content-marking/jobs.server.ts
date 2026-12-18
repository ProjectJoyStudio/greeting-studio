// Background marking jobs (order 30.1): one durable job per finished file, written when the file
// is saved, so marking does not have to start when the customer asks for a download.
// Taking jobs is refused by the database unless processing AND scheduling are switched on; both
// are locked off until the owner authorizes activation. Service rights only.
import type { ContentKey } from "./records.server";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;
async function service(): Promise<Loose> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

export interface JobFile {
  key: ContentKey;
  file: { bucket: string; path: string };
  userId?: string | null;
  projectId?: string | null;
}

// Writes the job for one finished file; a repeated call keeps the one job. `fresh` = the file was
// just saved (a finished or failed job starts again); otherwise a failed job is left as it is, so
// the number of attempts stays bounded. Never throws: the product's own work is already done.
export async function enqueueMarkingJob(item: JobFile, fresh: boolean): Promise<void> {
  try {
    const db = await service();
    const { error } = await db.rpc("content_marking_job_enqueue", {
      p_product: item.key.product, p_content_ref: item.key.contentRef, p_bucket: item.file.bucket, p_path: item.file.path,
      p_user: item.userId ?? null, p_project: item.projectId ?? null, p_fresh: fresh,
    });
    if (error) console.error("Content marking: a background job could not be written.", item.key.product, error.message);
  } catch (error) {
    console.error("Content marking: a background job could not be written.", item.key.product, error instanceof Error ? error.message : "error");
  }
}

export interface ClaimedJob {
  id: string;
  token: string;
  key: ContentKey;
  file: { bucket: string; path: string };
  attempts: number;
}

// Takes due jobs. Empty while processing or scheduling is switched off.
export async function claimMarkingJobs(limit: number, leaseSeconds = 600): Promise<ClaimedJob[]> {
  const db = await service();
  const { data, error } = await db.rpc("content_marking_job_claim", { p_limit: limit, p_lease_seconds: leaseSeconds });
  if (error) throw new Error("content_marking_jobs_unavailable");
  return ((data ?? []) as Array<Record<string, unknown>>).map((row): ClaimedJob => ({
    id: String(row["id"]), token: String(row["lease_token"]),
    key: { product: row["product"] as ContentKey["product"], contentRef: String(row["content_ref"]) },
    file: { bucket: String(row["bucket"]), path: String(row["path"]) },
    attempts: Number(row["attempts"] ?? 0),
  }));
}

// Ends a claimed job. "retry" becomes "failed" in the database once the attempts are used up.
export async function finishMarkingJob(job: ClaimedJob, outcome: "done" | "cancelled" | "retry", note: string, retrySeconds = 300): Promise<string> {
  const db = await service();
  const { data, error } = await db.rpc("content_marking_job_finish", {
    p_job_id: job.id, p_token: job.token, p_outcome: outcome, p_note: note.slice(0, 300), p_retry_seconds: retrySeconds,
  });
  if (error) throw new Error("content_marking_jobs_unavailable");
  return String(data);
}

// Recovery: a failed or cancelled job gets a new set of attempts; its history is kept.
export async function requeueMarkingJob(jobId: string): Promise<boolean> {
  const db = await service();
  const { data, error } = await db.rpc("content_marking_job_requeue", { p_job_id: jobId });
  if (error) throw new Error("content_marking_jobs_unavailable");
  return !!data;
}
