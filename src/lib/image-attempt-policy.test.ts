import { describe, expect, it } from "vitest";
import { imageFailureOutcome, rejectedImageHttp, validateImageRequestId } from "./image-attempt-policy";

describe("image attempt reservation evidence", () => {
  it("never releases an unknown acceptance after transport failure", () => {
    expect(imageFailureOutcome(new Error("lost response"))).toBe("uncertain");
    expect(imageFailureOutcome({ code: "timeout" })).toBe("uncertain");
    expect(rejectedImageHttp(503)).toBe("uncertain");
    expect(rejectedImageHttp(408)).toBe("uncertain");
    expect(rejectedImageHttp(200)).toBe("uncertain");
  });
  it("returns attempts only on confirmed rejection or confirmed failure", () => {
    expect(imageFailureOutcome({ definitelyRejected: true })).toBe("rejected");
    expect(imageFailureOutcome({ attemptOutcome: "failed" })).toBe("failed");
    expect(rejectedImageHttp(429)).toBe("rejected");
  });
  it("requires a persistent logical request identifier", () => {
    expect(() => validateImageRequestId("")).toThrow("request_id_required");
    const id = "bc2b4fb0-59b1-4e77-9c62-6176f54253f8";
    expect(validateImageRequestId(id)).toBe(id);
  });
});