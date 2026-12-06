/** Image submission evidence only; a timeout or a lost response is never a rejection. */
export type ImageAttemptOutcome = "rejected" | "failed" | "uncertain";
export type ImagePredictionCheckpoint = (taskId: string | null, outcome: string) => Promise<void>;

export function imageFailureOutcome(error: unknown): ImageAttemptOutcome {
  if (!error || typeof error !== "object") return "uncertain";
  const e = error as { attemptOutcome?: ImageAttemptOutcome; definitelyRejected?: boolean; code?: string };
  if (e.attemptOutcome) return e.attemptOutcome;
  if (e.definitelyRejected || e.code === "missing_token" || e.code === "no_generator" || e.code === "queue_full" || e.code === "queue_timeout") return "rejected";
  return "uncertain";
}

export function rejectedImageHttp(status: number): ImageAttemptOutcome {
  return status >= 400 && status < 500 && status !== 408 ? "rejected" : "uncertain";
}

export function validateImageRequestId(value: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) throw new Error("request_id_required");
  return value;
}