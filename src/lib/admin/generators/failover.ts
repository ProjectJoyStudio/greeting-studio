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
 * Identity for a request that has no record of its own (a text, a translation):
 * derived from who asks and from the exact content, never from the clock or a
 * random value. Repeating the same request yields the same key.
 */
export async function contentJobKey(functionId: string, scope: string | null | undefined, parts: unknown[]): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify([scope ?? "", ...parts]));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  return jobKeyOf(functionId, `c-${hex.slice(0, 40)}`);
}
