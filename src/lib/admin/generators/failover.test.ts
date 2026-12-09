import { describe, expect, it } from "vitest";
import { contentJobKey, jobKeyOf, mayFailover, submissionEvidence } from "./failover";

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
  it("is the same for every retry of the same job", async () => {
    expect(jobKeyOf("live_cards.animation", "a1")).toBe("live_cards.animation:a1");
    const first = await contentJobKey("translation.catalog_text", "u1", [["hello"], "en", "de"]);
    const again = await contentJobKey("translation.catalog_text", "u1", [["hello"], "en", "de"]);
    const other = await contentJobKey("translation.catalog_text", "u1", [["hello"], "en", "fr"]);
    expect(again).toBe(first);
    expect(other).not.toBe(first);
  });
});
