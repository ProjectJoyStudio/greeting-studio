import { describe, expect, it } from "vitest";
import { mp4RecoveryOptions, recoveryReasonValid, type Mp4RecoveryJob } from "./mp4-recovery";

const now = Date.parse("2027-01-02T12:00:00Z");
const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
const job = (patch: Partial<Mp4RecoveryJob>): Mp4RecoveryJob => ({ status: "failed", providerJobId: "job-1", recheckAt: null, submittedAt: ago(600), updatedAt: ago(500), leaseUntil: null, deliveredAt: null, paid: { charged: true, refunded: false }, ...patch });

describe("Create Card video file recovery", () => {
  it("never offers a new preparation or a refund while the outcome is uncertain", () => {
    const options = mp4RecoveryOptions(job({ status: "needs_review" }), now);
    expect(options.prepareAgain).toBe(false);
    expect(options.refund).toBe("closed");
    expect(options.recheck).toBe(true);
    expect(options.confirmFailed).toBe("recheck_first");
  });
  it("lets a failure be confirmed only after the earlier run can no longer write the file", () => {
    expect(mp4RecoveryOptions(job({ status: "needs_review", recheckAt: ago(300), submittedAt: ago(60) }), now).confirmFailed).toBe("wait");
    expect(mp4RecoveryOptions(job({ status: "needs_review", recheckAt: ago(300) }), now).confirmFailed).toBe("open");
    expect(mp4RecoveryOptions(job({ status: "needs_review", providerJobId: null, submittedAt: null, updatedAt: ago(30) }), now).confirmFailed).toBe("wait");
    expect(mp4RecoveryOptions(job({ status: "needs_review", providerJobId: null, submittedAt: null, updatedAt: ago(130) }), now)).toMatchObject({ recheck: false, confirmFailed: "open" });
  });
  it("refunds only a recorded, not yet refunded charge of a definitely failed file", () => {
    expect(mp4RecoveryOptions(job({}), now)).toMatchObject({ prepareAgain: true, refund: "open" });
    expect(mp4RecoveryOptions(job({ paid: null }), now).refund).toBe("free_music");
    expect(mp4RecoveryOptions(job({ paid: { charged: true, refunded: true } }), now)).toMatchObject({ prepareAgain: false, refund: "refunded" });
    expect(mp4RecoveryOptions(job({ paid: { charged: false, refunded: false } }), now).refund).toBe("closed");
    for (const status of ["ready", "delivered", "queued", "processing", "verifying"]) expect(mp4RecoveryOptions(job({ status }), now).refund).toBe("closed");
  });
  it("offers nothing while the file is being processed", () => {
    expect(mp4RecoveryOptions(job({ leaseUntil: new Date(now + 60_000).toISOString() }), now)).toEqual({ recheck: false, confirmFailed: "closed", prepareAgain: false, refund: "closed" });
  });
  it("requires a reason of 10 to 500 characters", () => {
    expect(recoveryReasonValid("too short")).toBe(false);
    expect(recoveryReasonValid("RunPod service removed")).toBe(true);
    expect(recoveryReasonValid("x".repeat(501))).toBe(false);
  });
});
