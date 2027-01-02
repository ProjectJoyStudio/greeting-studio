/** Super Admin recovery of Create Card video files: which step is open for a job. Mirrors the database rules. */
export const MP4_RECOVERY_ACTIONS = ["recheck", "confirm_failed", "prepare_again"] as const;
export type Mp4RecoveryAction = (typeof MP4_RECOVERY_ACTIONS)[number];
/** The upload address handed to the provider is valid for two hours; only after that can no earlier run write the file. */
export const MP4_CONFIRM_WAIT_MS = 2 * 3600_000;
const SETTLE_MS = 10 * 60_000;
export const RECOVERY_REASON_MIN = 10;
export const RECOVERY_REASON_MAX = 500;

export type Mp4RecoveryJob = {
  status: string; providerJobId: string | null; recheckAt: string | null; submittedAt: string | null; updatedAt: string;
  leaseUntil: string | null; deliveredAt: string | null;
  /** The composition recorded in the job: null for free library music. */
  paid: { charged: boolean; refunded: boolean } | null;
};
export type Mp4RecoveryOptions = {
  recheck: boolean;
  /** "recheck_first" while the provider outcome was never re-read, "wait" until an earlier run can no longer write. */
  confirmFailed: "open" | "recheck_first" | "wait" | "closed";
  prepareAgain: boolean;
  refund: "open" | "free_music" | "refunded" | "closed";
};
export function mp4RecoveryOptions(job: Mp4RecoveryJob, now: number): Mp4RecoveryOptions {
  const closed: Mp4RecoveryOptions = { recheck: false, confirmFailed: "closed", prepareAgain: false, refund: "closed" };
  if (job.leaseUntil && Date.parse(job.leaseUntil) > now) return closed;
  if (job.status === "needs_review") {
    const since = Date.parse(job.submittedAt ?? job.updatedAt);
    const confirmFailed = job.providerJobId && !job.recheckAt ? "recheck_first"
      : now - since < MP4_CONFIRM_WAIT_MS || now - Date.parse(job.updatedAt) < SETTLE_MS ? "wait" : "open";
    return { ...closed, recheck: Boolean(job.providerJobId), confirmFailed };
  }
  if (job.status !== "failed" || job.deliveredAt) return closed;
  const refund = !job.paid ? "free_music" : job.paid.refunded ? "refunded" : job.paid.charged ? "open" : "closed";
  // A refunded composition is never turned into a video file again.
  return { ...closed, prepareAgain: refund !== "refunded", refund };
}
export function recoveryReasonValid(reason: string) {
  const length = reason.trim().length;
  return length >= RECOVERY_REASON_MIN && length <= RECOVERY_REASON_MAX;
}
