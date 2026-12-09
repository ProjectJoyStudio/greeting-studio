// The job a server request or the background dispatcher is running right now.
//
// It travels with the call chain, so every generator request made on behalf of
// a queued job — whichever product code issues it — carries that job's own
// identity and follows the same waiting rules.
import { AsyncLocalStorage } from "node:async_hooks";

export interface ActiveJob {
  /** The durable id of the job: its identity for every generator request. */
  jobId: string;
  /** The function the job belongs to; only its requests may wait durably. */
  functionId: string;
  /** How long the current run itself waits for a free place. */
  waitMs: number;
  /** Seconds the job may still wait in the queue; null on its last run. */
  holdSeconds: number | null;
  /** The waiting limit passed before any generator took the job: no place is given any more. */
  expired?: boolean;
  /** Told when a place was refused for that reason. */
  onExpiredRefusal?: () => void;
  /** Durable checkpoint taken right before a provider is contacted. */
  onContact: (generatorKey: string) => Promise<void>;
}

const storage = new AsyncLocalStorage<ActiveJob>();

export function activeJob(): ActiveJob | undefined {
  return storage.getStore();
}

export function runAsJob<T>(job: ActiveJob, run: () => Promise<T>): Promise<T> {
  return storage.run(job, run);
}
