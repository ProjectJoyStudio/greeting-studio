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
  // component = a part of a composed page (Memory Book): no visible icon of its own.
  usage?: "standalone" | "component";
  // The product's own creation date of the item, when the caller knows it. Used only when no
  // generation record exists; it tells a historical file from new work (order 30.3).
  createdAt?: string | null;
}

// Writes the job for one finished file; a repeated call keeps the one job. `fresh` = the file was
// just saved (a finished or failed job starts again); otherwise a failed job is left as it is, so
// the number of attempts stays bounded. `requested` = a customer explicitly asked for this file
// and its marking was missing: only then is a job from the backlog taken without an
// administrator's approval (order 30.2). Whether the job is historical backlog is decided in the
// database from the content's stored generation records, never from the moment this is called
// (order 30.3). Never throws: the product's own work is already done.
export async function enqueueMarkingJob(item: JobFile, fresh: boolean, requested = false): Promise<void> {
  try {
    const db = await service();
    const { error } = await db.rpc("content_marking_job_enqueue", {
      p_product: item.key.product, p_content_ref: item.key.contentRef, p_bucket: item.file.bucket, p_path: item.file.path,
      p_user: item.userId ?? null, p_project: item.projectId ?? null, p_fresh: fresh,
      p_usage: item.usage ?? "standalone", p_requested: requested, p_created_at: item.createdAt ?? null,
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
  usage: "standalone" | "component";
  // Whether engines that charge per file may be used for this job: yes for new content, for a
  // historical file only inside a batch an administrator approved with a cost limit.
  paidAllowed: boolean;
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
    usage: row["usage"] === "component" ? "component" : "standalone",
    paidAllowed: row["paid_allowed"] === true,
  }));
}

export type JobOutcome = "done" | "failed" | "cancelled" | "retry";

// Ends a claimed job. "retry" becomes "failed" in the database once the attempts are used up.
// "failed" = the marking cannot be completed: it is recorded with its reason, never dropped.
// "cancelled" only when the file itself no longer exists. `cost` is what this attempt's marking
// cost, when an engine reported it; it counts against the job's approved backlog batch.
export async function finishMarkingJob(
  job: ClaimedJob, outcome: JobOutcome, note: string, retrySeconds = 300, cost: { amount: number; currency: string } | null = null,
): Promise<string> {
  const db = await service();
  const { data, error } = await db.rpc("content_marking_job_finish", {
    p_job_id: job.id, p_token: job.token, p_outcome: outcome, p_note: note.slice(0, 300), p_retry_seconds: retrySeconds,
    p_cost: cost?.amount ?? null, p_currency: cost?.currency ?? null,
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

// The state of one file's job, for telling a customer why a file is not ready yet.
// waitsForApproval = the job belongs to the backlog that only an administrator can release.
export async function readJobState(key: ContentKey, file: { bucket: string; path: string }): Promise<{ status: string; waitsForApproval: boolean } | null> {
  const db = await service();
  const same = (q: Loose): Loose => q.eq("product", key.product).eq("content_ref", key.contentRef).eq("bucket", file.bucket).eq("path", file.path);
  const [job, backlog] = await Promise.all([
    same(db.from("content_marking_jobs").select("status")).maybeSingle(),
    same(db.from("content_marking_backlog").select("id")).maybeSingle(),
  ]);
  if (job.error || backlog.error) throw new Error("content_marking_jobs_unavailable");
  return job.data ? { status: String(job.data.status), waitsForApproval: !!backlog.data } : null;
}
