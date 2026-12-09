import { describe, expect, it } from "vitest";
import { attemptJobKey, isQueueSignal, jobKeyOf, mayFailover, submissionEvidence } from "./failover";

describe("failover evidence", () => {
  it("allows another generator only when the first one certainly did not take the job", () => {
    expect(mayFailover({ notSent: true, code: "generator_busy" })).toBe(true);
    expect(mayFailover({ definitelyRejected: true })).toBe(true);
    expect(mayFailover({ code: "missing_token" })).toBe(true);
    expect(mayFailover({ status: 422 })).toBe(true);
  });

  it("never resends after a timeout, a lost connection or a server error", () => {
    expect(mayFailover(new Error("fetch failed"))).toBe(false);
    expect(mayFailover({ category: "network", status: null })).toBe(false);
    expect(mayFailover({ status: 408 })).toBe(false);
    expect(mayFailover({ status: 503 })).toBe(false);
    expect(mayFailover({ category: "empty_result", status: 200 })).toBe(false);
    expect(submissionEvidence(null)).toBe("uncertain");
  });

  it("never starts a second generator for a job that is queued or already handled", () => {
    expect(mayFailover({ notSent: true, code: "job_in_progress" })).toBe(false);
    expect(mayFailover({ notSent: true, code: "generator_queued" })).toBe(false);
  });
});

describe("job identity", () => {
  it("is the same for every retry of the same job", () => {
    expect(jobKeyOf("live_cards.animation", "a1")).toBe("live_cards.animation:a1");
    expect(attemptJobKey("greeting_cards.greeting_text", "attempt-0001")).toBe("greeting_cards.greeting_text:attempt-0001");
  });

  it("keeps two separately authorized requests apart, even with identical content", () => {
    const first = attemptJobKey("translation.catalog_text");
    const second = attemptJobKey("translation.catalog_text");
    expect(second).not.toBe(first);
  });

  it("treats a queued or already-handled job as a signal, not a failure", () => {
    expect(isQueueSignal({ code: "generator_queued" })).toBe(true);
    expect(isQueueSignal({ code: "job_in_progress" })).toBe(true);
    expect(isQueueSignal({ code: "generator_busy" })).toBe(false);
  });
});
