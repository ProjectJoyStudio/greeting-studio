// ---------------------------------------------------------------------------
// Evidence rules shared by every generator-backed request.
//
// A second generator may be tried ONLY when it is certain that the first one
// never accepted the work. A timeout, a lost connection, a server error or an
// unreadable answer proves nothing: the provider may be working on the job and
// may bill it, so the same job is never handed to another generator then.
// ---------------------------------------------------------------------------

/** Failure codes raised before a provider accepted anything. */
const NOT_ACCEPTED_CODES = new Set([
  "not_configured",
  "missing_token",
  "invalid_token",
  "insufficient_credit",
  "quota_exceeded",
  "rate_limited",
  "no_generator",
  "queue_full",
  "queue_timeout",
  "generator_busy",
  "capacity_unavailable",
  "engine_incompatible",
  "audio_too_long",
  "checkpoint_failed",
]);

/** Codes after which no generator may be tried: the job is already handled elsewhere. */
const STOP_CODES = new Set(["job_in_progress", "generator_queued"]);

export type SubmissionEvidence = "not_sent" | "rejected" | "uncertain";

/** What a failed attempt proves about the provider. Unknown always means "uncertain". */
export function submissionEvidence(error: unknown): SubmissionEvidence {
  if (!error || typeof error !== "object") return "uncertain";
  const e = error as {
    notSent?: unknown;
    definitelyRejected?: unknown;
    rejected?: unknown;
    attemptOutcome?: unknown;
    canFallback?: unknown;
    code?: unknown;
    category?: unknown;
    status?: unknown;
    httpStatus?: unknown;
  };
  if (e.notSent === true) return "not_sent";
  if (e.attemptOutcome === "uncertain") return "uncertain";
  if (e.definitelyRejected === true || e.rejected === true || e.attemptOutcome === "rejected" || e.canFallback === true) {
    return "rejected";
  }
  for (const code of [e.code, e.category]) {
    if (typeof code === "string" && NOT_ACCEPTED_CODES.has(code)) return "rejected";
  }
  const status = typeof e.status === "number" ? e.status : typeof e.httpStatus === "number" ? e.httpStatus : null;
  // An explicit refusal answer. 408 and every 5xx leave acceptance unknown.
  if (status !== null && status >= 400 && status < 500 && status !== 408) return "rejected";
  return "uncertain";
}

/**
 * True when the error only says "this job waits in the queue" or "this job is
 * already being handled": not a failure, so nothing is refunded, released or
 * sent elsewhere — the product leaves its reservation as it is.
 */
export function isQueueSignal(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && STOP_CODES.has(code);
}

/** True only when another permitted generator may receive the same job. */
export function mayFailover(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === "string" && STOP_CODES.has(code)) return false;
  return submissionEvidence(error) !== "uncertain";
}

/**
 * The durable identity of one logical job: the function plus the product's own
 * record id, e.g. "live_cards.animation:<animation id>". The same job always
 * gets the same key, so a retry can never be mistaken for a new job.
 */
export function jobKeyOf(functionId: string, id: string): string {
  return `${functionId}:${id}`;
}

/**
 * Identity for a request that has no product record of its own: the id of the
 * authorized attempt, minted once where the customer's action enters the
 * server and reused by every engine and retry of that action. Two separate
 * actions — even with identical words and pictures — get different ids, so
 * they are never mistaken for one job.
 */
export function attemptJobKey(functionId: string, attemptId?: string | null): string {
  return jobKeyOf(functionId, attemptId && attemptId.length >= 8 ? attemptId : `a-${crypto.randomUUID()}`);
}
