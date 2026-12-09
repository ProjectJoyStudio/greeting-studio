// ---------------------------------------------------------------------------
// The shared durable generation queue.
//
// One engine for every product. A job is ONE authorized generation attempt of
// one function (its queue partition), stored in generator_jobs before anything
// is sent anywhere. It is run either by the customer's own request or — when
// every permitted generator is busy — later by the background dispatcher, with
// no page open. Both use the same product code (handlers.server.ts) and the
// same generator places (withGeneratorSlot), so there is one queue, not four.
//
// Rules kept here:
//  • one job, one runner: a job is claimed atomically with a token;
//  • first come, first served inside a function;
//  • the provider is contacted only after a durable "submitting" checkpoint;
//  • a busy generator never fails a job — it goes back to its place in line;
//  • an unknown outcome is never repeated: it ends as "needs_review";
//  • a finished job is never run again — its stored outcome is returned.
// ---------------------------------------------------------------------------

import { isQueueSignal, submissionEvidence } from "@/lib/admin/generators/failover";
import { runAsJob } from "./context.server";

export type JobStatus = "waiting" | "submitting" | "completed" | "failed" | "needs_review" | "unavailable" | "cancelled";

/** What a product handler reports about one run. */
export type JobOutcome =
  | { status: "completed"; result: unknown }
  | { status: "failed" | "needs_review" | "unavailable"; code: string; result?: unknown }
  /** Not a failure: the product's own record says the job is still under way. */
  | { status: "waiting" };

export interface JobRun {
  jobId: string;
  ownerId: string;
  functionId: string;
  subject: string | null;
  input: unknown;
  /** Small notes the handler keeps between runs (for example "creation already claimed"). */
  state: Record<string, unknown>;
  saveState: (patch: Record<string, unknown>) => Promise<void>;
}

export type JobHandler = (run: JobRun) => Promise<JobOutcome>;

/** What the customer's screen may know about a job. */
export interface JobView {
  jobId: string;
  status: JobStatus;
  code: string | null;
  result: unknown;
  /** True when this very call ran the job to its end. */
  ranNow: boolean;
}

interface JobRow {
  id: string;
  function_id: string;
  owner_id: string;
  subject: string | null;
  input: unknown;
  state: Record<string, unknown> | null;
  status: JobStatus;
  result: unknown;
  error_code: string | null;
  wait_deadline: string;
  contacted_at?: string | null;
}

/** How a claimed job stands against its waiting limit (decided in the database at claim time). */
interface RunMode {
  waitMs: number;
  /** The limit passed and no generator had taken the job: it must not be sent any more. */
  expired: boolean;
  /**
   * A generator took the job more than the review time ago (one hour,
   * generator_queue_config.review_seconds) and there is still no outcome:
   * review, never expiry, refund or a second send.
   */
  overdue: boolean;
}

type Db = {
  rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
  from: (table: string) => any;
};

async function db(): Promise<Db> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as Db;
}

/** The customer's own request waits this long for a place before it is told "queued". */
const INLINE_WAIT_MS = 20_000;
/** A runner's claim; renewed while the product code is working. */
const CLAIM_SECONDS = 300;
const RENEW_MS = 30_000;

const viewOf = (row: Pick<JobRow, "id" | "status" | "error_code" | "result">, ranNow = false): JobView => ({
  jobId: row.id, status: row.status, code: row.error_code, result: row.result ?? null, ranNow,
});

async function readJob(store: Db, id: string, ownerId?: string): Promise<JobRow | null> {
  let query = store.from("generator_jobs")
    .select("id, function_id, owner_id, subject, input, state, status, result, error_code, wait_deadline")
    .eq("id", id);
  if (ownerId) query = query.eq("owner_id", ownerId);
  const { data } = await query.maybeSingle();
  return (data as JobRow | null) ?? null;
}

/** Runs one claimed job with the product's own code and records how it ended. */
async function execute(store: Db, job: JobRow, token: string, mode: RunMode): Promise<JobView> {
  const { handlerFor } = await import("./handlers.server");
  const finish = async (status: JobStatus, result: unknown, code: string | null) => {
    const { data, error } = await store.rpc("finish_generator_job", {
      p_id: job.id, p_token: token, p_status: status, p_result: result ?? null, p_code: code,
    });
    // Another runner owns the record now, or it could not be written: report what is stored.
    if (error || data !== true) {
      const stored = await readJob(store, job.id);
      return stored ? viewOf(stored) : viewOf({ ...job, status: "needs_review", error_code: "record_unavailable" });
    }
    return viewOf({ id: job.id, status, error_code: status === "completed" ? null : code, result }, status !== "waiting");
  };

  // "Still handled elsewhere" keeps the job waiting. Past its limits the
  // outcome is unknown and a person decides; nothing is resent or refunded.
  const final = mode.expired || mode.overdue;
  const unresolved = () => final
    ? finish("needs_review", null, mode.overdue ? "unresolved_after_processing" : "unresolved_after_wait")
    : finish("waiting", null, null);
  // This run certainly sent nothing: the job waits for a generator again, so
  // its waiting limit applies to it.
  const backInLine = async () => {
    await store.rpc("clear_generator_job_contact", { p_id: job.id, p_token: token }).then(undefined, () => undefined);
    return finish("waiting", null, null);
  };

  const handler = await handlerFor(job.function_id);
  if (!handler) return finish("unavailable", null, "no_handler");

  const remaining = Math.floor((Date.parse(job.wait_deadline) - Date.now()) / 1000);
  let contacted = false;
  // Set when a generator place was refused because the waiting limit had passed.
  let refusedByLimit = false;
  const renewal = setInterval(() => {
    void store.rpc("renew_generator_job", { p_id: job.id, p_token: token, p_lease_seconds: CLAIM_SECONDS })
      .then(undefined, () => { /* the next renewal tries again */ });
  }, RENEW_MS);
  try {
    const outcome = await runAsJob({
      jobId: job.id,
      functionId: job.function_id,
      waitMs: final ? 0 : mode.waitMs,
      holdSeconds: final || remaining < 60 ? null : remaining,
      // Past the waiting limit no generator place is given at all: the product
      // code ends the attempt through its ordinary "nothing was sent" rule.
      expired: mode.expired,
      onExpiredRefusal: () => { refusedByLimit = true; },
      onContact: async (generatorKey) => {
        const { data, error } = await store.rpc("mark_generator_job_contacted", {
          p_id: job.id, p_token: token, p_generator: generatorKey, p_lease_seconds: CLAIM_SECONDS,
        });
        if (error || data !== true) {
          // The database refuses the checkpoint once the limit has passed.
          if (!error && !job.contacted_at && Date.parse(job.wait_deadline) < Date.now()) refusedByLimit = true;
          throw new Error("job_checkpoint_failed");
        }
        contacted = true;
      },
    }, () => handler({
      jobId: job.id,
      ownerId: job.owner_id,
      functionId: job.function_id,
      subject: job.subject,
      input: job.input,
      state: job.state ?? {},
      saveState: async (patch) => {
        const { data, error } = await store.rpc("save_generator_job_state", { p_id: job.id, p_token: token, p_state: patch });
        if (error || data !== true) throw new Error("job_state_not_saved");
      },
    }));
    if (outcome.status === "waiting") return await unresolved();
    if (outcome.status === "completed") return await finish("completed", outcome.result, null);
    // The product closed the attempt because the limit refused it a generator.
    const code = refusedByLimit && !contacted && outcome.status === "failed" ? "queue_expired" : outcome.code;
    return await finish(outcome.status, outcome.result ?? null, code);
  } catch (err) {
    // Waiting for a generator, or already handled elsewhere: back in line, same turn.
    if (isQueueSignal(err)) {
      const queuedOnly = (err as { code?: unknown }).code === "generator_queued";
      return queuedOnly ? await backInLine() : await unresolved();
    }
    const code = String((err as { code?: unknown } | null)?.code ?? "generation_failed").slice(0, 80);
    const evidence = submissionEvidence(err);
    if (evidence === "not_sent") {
      if (mode.expired) return await finish("failed", null, "queue_expired");
      if (mode.overdue) return await unresolved();
      return await backInLine();
    }
    if (evidence === "rejected") return await finish("failed", null, code);
    console.error(`Queued job ${job.id} (${job.function_id}) ended without a known outcome.`, err);
    // A provider may have taken the work: never run it again automatically.
    return contacted ? await finish("needs_review", null, "outcome_unknown") : await finish("failed", null, "handler_error");
  } finally {
    clearInterval(renewal);
    if (mode.expired) {
      // An expired job gives its turn in the generator line back.
      try {
        const { leaveGeneratorQueue } = await import("@/lib/admin/generators/runtime.server");
        const { jobKeyOf } = await import("@/lib/admin/generators/failover");
        await leaveGeneratorQueue(jobKeyOf(job.function_id, job.id));
      } catch { /* the ticket lapses on its own */ }
    }
  }
}

/** Tries to run one waiting job now. Does nothing when it is not this job's turn. */
async function drive(store: Db, jobId: string, waitMs: number): Promise<JobView | null> {
  const { data, error } = await store.rpc("claim_generator_job", { p_id: jobId, p_lease_seconds: CLAIM_SECONDS });
  const claim = (data ?? {}) as { claimed?: boolean; token?: string; job?: JobRow; expired?: boolean; overdue?: boolean };
  if (error || !claim.claimed || !claim.token || !claim.job) return null;
  return execute(store, claim.job, claim.token, { waitMs, expired: claim.expired === true, overdue: claim.overdue === true });
}

export interface JobSpec {
  functionId: string;
  ownerId: string;
  /** "create_card" | "live_card" | "pvg" | "memory_book" */
  product: string;
  /** The order, draft, project or book the job belongs to. */
  subject?: string | null;
  /**
   * The id of this authorized attempt. Retries of the same attempt repeat it;
   * a new action gets a new one, even with identical content.
   */
  attemptId: string;
  /** Everything the handler needs to run the job later, with no request. */
  input: unknown;
  /** True when the product's own record refuses a second provider request. */
  resumable?: boolean;
  /** Overrides the function's configured waiting limit (wait-limits.ts); normally left out. */
  waitSeconds?: number;
}

/**
 * Stores the job and runs it at once when a generator is free. When every
 * permitted generator is busy the job stays stored and "waiting" is returned:
 * the request may end and the customer may leave.
 */
export async function runQueuedJob(spec: JobSpec): Promise<JobView> {
  const store = await db();
  const { data, error } = await store.rpc("enqueue_generator_job", {
    p_function: spec.functionId, p_owner: spec.ownerId, p_product: spec.product,
    p_subject: spec.subject ?? null, p_attempt_key: spec.attemptId, p_input: spec.input ?? {},
    p_wait_seconds: spec.waitSeconds ?? null, p_resumable: spec.resumable === true,
  });
  const queued = data as { id?: string; status?: JobStatus; result?: unknown; code?: string | null } | null;
  if (error || !queued?.id || !queued.status) throw new Error("generation_queue_unavailable");
  if (queued.status !== "waiting") {
    return { jobId: queued.id, status: queued.status, code: queued.code ?? null, result: queued.result ?? null, ranNow: false };
  }
  const ran = await drive(store, queued.id, INLINE_WAIT_MS);
  if (ran) return ran;
  const stored = await readJob(store, queued.id);
  return stored ? viewOf(stored) : { jobId: queued.id, status: "waiting", code: null, result: null, ranNow: false };
}

/**
 * The customer's screen asks how its job is doing. While the page is open this
 * also gives the job a chance to run, so the queue moves even between two
 * passes of the background dispatcher.
 */
export async function jobForOwner(ownerId: string, jobId: string): Promise<JobView | null> {
  const store = await db();
  const row = await readJob(store, jobId, ownerId);
  if (!row) return null;
  if (row.status !== "waiting") return viewOf(row);
  const ran = await drive(store, row.id, 3_000);
  if (ran) return ran;
  const fresh = await readJob(store, jobId, ownerId);
  return fresh ? viewOf(fresh) : viewOf(row);
}

/** Jobs of this customer that are not finished yet, oldest first. */
export async function openJobsOfOwner(ownerId: string, functionIds: string[], subject?: string | null): Promise<Array<{ jobId: string; functionId: string; subject: string | null; status: JobStatus; queuedAt: string }>> {
  if (!functionIds.length) return [];
  const store = await db();
  let query = store.from("generator_jobs")
    .select("id, function_id, subject, status, queued_at")
    .eq("owner_id", ownerId).in("function_id", functionIds).in("status", ["waiting", "submitting"]);
  if (subject) query = query.eq("subject", subject);
  const { data } = await query.order("queued_at", { ascending: true }).limit(20);
  return ((data ?? []) as Array<{ id: string; function_id: string; subject: string | null; status: JobStatus; queued_at: string }>)
    .map((r) => ({ jobId: r.id, functionId: r.function_id, subject: r.subject, status: r.status, queuedAt: r.queued_at }));
}

export interface QueuePass { claimed: number; completed: number; waiting: number; failed: number; review: number }

/**
 * One pass of the background dispatcher: the oldest waiting jobs of every
 * function, each claimed for this runner only. Jobs of one function run in
 * their order and stop at the first one that still finds no free generator —
 * the ones behind it could not be served either. Different functions run side
 * by side.
 */
export async function processGenerationQueue(perFunction = 2, budgetMs = 45_000): Promise<QueuePass> {
  const store = await db();
  const pass: QueuePass = { claimed: 0, completed: 0, waiting: 0, failed: 0, review: 0 };
  const { data, error } = await store.rpc("claim_generator_jobs", { p_per_function: perFunction, p_lease_seconds: CLAIM_SECONDS });
  if (error) throw new Error("generation_queue_unavailable");
  const claims = (Array.isArray(data) ? data : []) as Array<{ token: string; job: JobRow; expired?: boolean; overdue?: boolean }>;
  pass.claimed = claims.length;
  const started = Date.now();
  const byFunction = new Map<string, typeof claims>();
  for (const claim of claims) {
    const list = byFunction.get(claim.job.function_id) ?? [];
    list.push(claim);
    byFunction.set(claim.job.function_id, list);
  }
  const giveBack = (claim: (typeof claims)[number]) =>
    store.rpc("finish_generator_job", { p_id: claim.job.id, p_token: claim.token, p_status: "waiting", p_result: null, p_code: null })
      .then(undefined, () => undefined);
  await Promise.all([...byFunction.values()].map(async (list) => {
    let blocked = false;
    for (const claim of list) {
      // Not started in this pass: the claim is given back so the job keeps its turn.
      if (blocked || Date.now() - started > budgetMs) { await giveBack(claim); pass.waiting += 1; continue; }
      let view: JobView;
      try {
        view = await execute(store, claim.job, claim.token, { waitMs: 0, expired: claim.expired === true, overdue: claim.overdue === true });
      } catch (err) {
        console.error(`Queued job ${claim.job.id} could not be run in this pass.`, err);
        pass.waiting += 1;
        continue;
      }
      if (view.status === "completed") pass.completed += 1;
      else if (view.status === "waiting" || view.status === "submitting") { pass.waiting += 1; blocked = true; }
      else if (view.status === "needs_review") pass.review += 1;
      else pass.failed += 1;
    }
  }));
  // Keeps the generator places of waiting jobs attended, so they stay first in line.
  try {
    const { touchQueuedJobs, reconcileGeneratorCapacity } = await import("@/lib/admin/generators/runtime.server");
    const { jobKeyOf } = await import("@/lib/admin/generators/failover");
    await reconcileGeneratorCapacity();
    const { data: waitingRows } = await store.from("generator_jobs").select("id, function_id").eq("status", "waiting").limit(500);
    await touchQueuedJobs(((waitingRows ?? []) as Array<{ id: string; function_id: string }>).map((r) => jobKeyOf(r.function_id, r.id)));
  } catch (err) {
    console.error("Generator places of waiting jobs could not be refreshed in this pass.", err);
  }
  // Incident monitoring rides on the same pass: attempts without a final
  // outcome for the review time are recorded, and recorded ones are updated
  // from the product records (a late result, a confirmed failure). It only
  // reads product records and never contacts a provider.
  try {
    await store.rpc("detect_generator_incidents", { p_limit: 50, p_force: false });
  } catch (err) {
    console.error("Generator incidents could not be checked in this pass.", err);
  }
  return pass;
}

// --- Jobs looked up by the product's own attempt ---------------------------

export interface AttemptJob {
  jobId: string;
  status: JobStatus;
  code: string | null;
  /** Until when the job may wait for a generator. */
  waitDeadline: string;
  /** True while a runner holds the job. */
  claimed: boolean;
}

/** The stored job of one authorized attempt (for example a film's own record id). */
export async function jobOfAttempt(ownerId: string, functionId: string, attemptId: string): Promise<AttemptJob | null> {
  const store = await db();
  const { data } = await store.from("generator_jobs")
    .select("id, status, error_code, wait_deadline, claim_until")
    .eq("owner_id", ownerId).eq("function_id", functionId).eq("attempt_key", attemptId)
    .maybeSingle();
  const row = data as { id: string; status: JobStatus; error_code: string | null; wait_deadline: string; claim_until: string | null } | null;
  if (!row) return null;
  return {
    jobId: row.id, status: row.status, code: row.error_code,
    waitDeadline: row.wait_deadline,
    claimed: Boolean(row.claim_until && Date.parse(row.claim_until) > Date.now()),
  };
}

/** Gives the job of one attempt a chance to run now, as an open page does. */
export async function driveAttempt(ownerId: string, functionId: string, attemptId: string): Promise<JobView | null> {
  const found = await jobOfAttempt(ownerId, functionId, attemptId);
  return found ? jobForOwner(ownerId, found.jobId) : null;
}

/**
 * Withdraws a job that is still waiting and that nobody is running. False
 * when a runner holds it or it already ended — then nothing is changed.
 */
export async function cancelWaitingJob(ownerId: string, jobId: string): Promise<boolean> {
  const store = await db();
  const { data, error } = await store.rpc("cancel_generator_job", { p_id: jobId, p_owner: ownerId });
  return !error && data === true;
}

/** What the handler stored for one of the owner's jobs. */
export async function jobRecordForOwner(ownerId: string, jobId: string): Promise<{ functionId: string; status: JobStatus; input: unknown; result: unknown } | null> {
  const row = await readJob(await db(), jobId, ownerId);
  return row ? { functionId: row.function_id, status: row.status, input: row.input, result: row.result } : null;
}

/**
 * True when the same customer asked for the same thing again (same function,
 * same order) after this job was stored: the newer request replaces it, so an
 * older job that only now gets its turn must not overwrite the newer result.
 */
export async function isSuperseded(jobId: string): Promise<boolean> {
  const store = await db();
  const { data: own } = await store.from("generator_jobs")
    .select("owner_id, function_id, subject, queued_at").eq("id", jobId).maybeSingle();
  const job = own as { owner_id: string; function_id: string; subject: string | null; queued_at: string } | null;
  if (!job?.subject) return false;
  const { data: newer } = await store.from("generator_jobs").select("id")
    .eq("owner_id", job.owner_id).eq("function_id", job.function_id).eq("subject", job.subject)
    .gt("queued_at", job.queued_at).neq("status", "cancelled").limit(1);
  return ((newer ?? []) as unknown[]).length > 0;
}

// --- Generated texts that finished while the customer was away -------------

export interface PendingText {
  jobId: string | null;
  status: "none" | "waiting" | "ready";
  text: string | null;
  /** The language the text was requested in, as the request recorded it. */
  language: string | null;
}

/**
 * The newest generated text of one order that the customer has not been shown
 * yet. Older requests of the same order are superseded by it and are never
 * offered again.
 */
export async function pendingTextOf(ownerId: string, functionIds: string[], subject: string): Promise<PendingText> {
  const none: PendingText = { jobId: null, status: "none", text: null, language: null };
  if (!functionIds.length || !subject) return none;
  const store = await db();
  const { data } = await store.from("generator_jobs")
    .select("id, status, result, input, queued_at")
    .eq("owner_id", ownerId).eq("subject", subject).in("function_id", functionIds)
    .is("delivered_at", null)
    .order("queued_at", { ascending: false }).limit(20);
  const rows = (data ?? []) as Array<{ id: string; status: JobStatus; result: unknown; input: unknown }>;
  const newest = rows[0];
  if (!newest) return none;
  const settle = async (ids: string[]) => {
    if (ids.length) await store.from("generator_jobs").update({ delivered_at: new Date().toISOString() }).in("id", ids).eq("owner_id", ownerId);
  };
  await settle(rows.slice(1).map((r) => r.id));
  if (newest.status === "waiting" || newest.status === "submitting") {
    return { jobId: newest.id, status: "waiting", text: null, language: null };
  }
  const text = (newest.result as { text?: unknown } | null)?.text;
  if (newest.status !== "completed" || typeof text !== "string" || !text.trim()) {
    // Nothing to restore: a failed request is not offered on reopening.
    await settle([newest.id]);
    return none;
  }
  const language = (newest.input as { language?: unknown } | null)?.language;
  return { jobId: newest.id, status: "ready", text, language: typeof language === "string" ? language : null };
}

/** Records that the customer has been shown this job's outcome. */
export async function markDelivered(ownerId: string, jobId: string): Promise<void> {
  const store = await db();
  await store.from("generator_jobs").update({ delivered_at: new Date().toISOString() })
    .eq("id", jobId).eq("owner_id", ownerId).is("delivered_at", null);
}
