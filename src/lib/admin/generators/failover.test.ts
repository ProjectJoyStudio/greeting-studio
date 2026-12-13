import { describe, expect, it } from "vitest";
import { attemptJobKey, healthSignal, isQueueSignal, jobKeyOf, mayFailover, submissionEvidence } from "./failover";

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

describe("generator health evidence", () => {
  it("reports rejected credentials and account limits for the asked generator, never for a whole provider", () => {
    expect(healthSignal({ status: 401 })).toEqual({ scope: "model", kind: "credentials_rejected", detail: "http 401" });
    expect(healthSignal({ code: "insufficient_credit" })).toEqual({ scope: "model", kind: "account_limit", detail: "insufficient_credit" });
  });

  it("calls a model unavailable on 410 only when the provider says so", () => {
    expect(healthSignal({ status: 410, message: "Replicate error [410]: google/gemini-2.5-flash is no longer available" })?.kind).toBe("model_unavailable");
    expect(healthSignal({ status: 410, message: "Replicate error [410]: Gone" })).toBeNull();
    expect(healthSignal({ status: 401, message: "model access denied" })?.kind).toBe("credentials_rejected");
  });

  it("places provider server errors and a missing model on that model only", () => {
    expect(healthSignal({ status: 503 })).toEqual({ scope: "model", kind: "provider_error", detail: "http 503" });
    expect(healthSignal({ status: 404, message: "Model not found" })?.kind).toBe("model_unavailable");
  });

  it("never blames the generator for a slow, lost, busy or content-refused request", () => {
    expect(healthSignal(new Error("fetch failed"))).toBeNull();
    expect(healthSignal({ status: 408 })).toBeNull();
    expect(healthSignal({ status: 422 })).toBeNull();
    expect(healthSignal({ status: 429 })).toBeNull();
    expect(healthSignal({ status: 404, message: "Image could not be loaded" })).toBeNull();
    expect(healthSignal({ notSent: true, code: "generator_busy" })).toBeNull();
    expect(healthSignal({ notSent: true, code: "generator_queued" })).toBeNull();
  });
});
