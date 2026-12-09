// Browser side of the shared generation queue: a product screen that was told
// "your request is waiting for a free generator" follows the stored job here
// until it has a real outcome. Nothing is estimated and nothing is repeated —
// the job is only watched.

export interface QueuedJobStatus {
  jobId: string;
  status: "waiting" | "processing" | "completed" | "failed" | "needs_review" | "unavailable";
  code: string | null;
}

/** Added by a server function to its usual answer when the job was queued instead of run. */
export interface QueuedMarker {
  queued?: { jobId: string };
}

type ReadJob = (args: { data: { jobId: string } }) => Promise<QueuedJobStatus>;

const POLL_MS = 4_000;

export const isSettled = (status: QueuedJobStatus["status"]) => status !== "waiting" && status !== "processing";

/** A fresh id for one customer action; a retry of the same action must reuse it. */
export function newAttemptId(): string {
  return crypto.randomUUID();
}

/**
 * Follows a queued job to its end. The customer may leave at any time: the job
 * is stored on the server and continues there; `signal` only stops watching.
 */
export async function watchGenerationJob(
  jobId: string,
  read: ReadJob,
  options: { onStatus?: (status: QueuedJobStatus) => void; signal?: AbortSignal } = {},
): Promise<QueuedJobStatus | null> {
  for (;;) {
    if (options.signal?.aborted) return null;
    let status: QueuedJobStatus | null = null;
    try {
      status = await read({ data: { jobId } });
    } catch {
      // A lost connection does not change the stored job; look again shortly.
    }
    if (status) {
      options.onStatus?.(status);
      if (isSettled(status.status)) return status;
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

/**
 * Turns "queued" into the function's ordinary answer: returns `first` as it is
 * when nothing was queued; otherwise waits for the stored job and lets
 * `finish` build the answer from its real outcome.
 */
export async function settleQueued<T>(
  first: T,
  read: ReadJob,
  options: {
    finish: (job: QueuedJobStatus) => T | Promise<T>;
    onWaiting?: () => void;
    signal?: AbortSignal;
  },
): Promise<T> {
  const queued = (first as QueuedMarker | null)?.queued;
  if (!queued) return first;
  options.onWaiting?.();
  const job = await watchGenerationJob(queued.jobId, read, options.signal ? { signal: options.signal } : {});
  if (!job) return first;
  return options.finish(job);
}
