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

// --- Generator health evidence ----------------------------------------------

/** What one failed provider request says about the generator itself. */
export interface HealthSignal {
  /**
   * Always the one generator that was asked. A provider account or an API key
   * is never a target: nothing is ever restricted for a whole provider.
   */
  scope: "model";
  kind: "credentials_rejected" | "account_limit" | "model_unavailable" | "provider_error";
  /** Safe to store and show: a status number or a code, never provider text. */
  detail: string;
}

const CREDENTIAL_CODES = new Set(["missing_token", "invalid_token", "not_configured"]);
const ACCOUNT_CODES = new Set(["insufficient_credit", "quota_exceeded"]);
/** The provider's own words that a model is gone; a bare 404 or 410 proves nothing. */
const MODEL_GONE = /\bmodel\b|\bversion\b|no longer available|deprecated|discontinued|retired|has been removed/i;

/**
 * Evidence that the generator (not this customer's request) is at fault, or
 * null when the failure proves nothing about it. Deliberately narrow: a
 * refusal of one request's content, a timeout, a lost connection or our own
 * busy queue never count, because their cause cannot be placed. Rate limits
 * are handled by the existing pause and are not counted here.
 *
 * "credentials_rejected" and "account_limit" are reported as an incident for
 * this generator and its provider but never restrict anything and never mean
 * that the model is gone. "model_unavailable" needs the provider's own words:
 * a bare 404 or 410 is not enough.
 */
export function healthSignal(error: unknown): HealthSignal | null {
  if (!error || typeof error !== "object") return null;
  const e = error as { code?: unknown; category?: unknown; status?: unknown; httpStatus?: unknown; message?: unknown; notSent?: unknown };
  const codes = [e.code, e.category].filter((c): c is string => typeof c === "string");
  const status = typeof e.status === "number" ? e.status : typeof e.httpStatus === "number" ? e.httpStatus : null;
  const named = (set: Set<string>) => codes.find((c) => set.has(c));
  const credential = named(CREDENTIAL_CODES);
  if (credential || status === 401) return { scope: "model", kind: "credentials_rejected", detail: credential ?? "http 401" };
  const account = named(ACCOUNT_CODES);
  if (account || status === 402) return { scope: "model", kind: "account_limit", detail: account ?? "http 402" };
  // Everything below needs a real answer from the provider.
  if (e.notSent === true || status === null) return null;
  if (codes.includes("model_not_found") || ((status === 404 || status === 410) && typeof e.message === "string" && MODEL_GONE.test(e.message))) {
    return { scope: "model", kind: "model_unavailable", detail: `http ${status}` };
  }
  if (status >= 500 && status <= 504) return { scope: "model", kind: "provider_error", detail: `http ${status}` };
  return null;
}
