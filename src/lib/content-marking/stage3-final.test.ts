// Written with order 30.2; not run by the owner's request.
import { describe, expect, it } from "vitest";
import { classifyHold, holdCode, holdKindOf } from "./hold";
import { MARKING_RULE_VERSION, decideMarking, needsVisibleDisclosure } from "./model";

describe("a part of a composed page", () => {
  const generated = { origin: "ai_generated" as const, uncertain: false, media: "image" as const };

  it("keeps its machine-readable markings and gets no visible icon of its own", () => {
    const part = decideMarking({ ...generated, embedded: true });
    expect(part.visible).toBe("not_required");
    expect(part.watermark).toBe("required");
    expect(part.credentials).toBe("required");
    expect(part.outcome).toBe("mark");
    expect(part.reasons).toContain("visible_carried_by_composition");
  });

  it("keeps the mandatory icon when the same file is handed out by itself", () => {
    expect(decideMarking(generated).visible).toBe("required");
    expect(needsVisibleDisclosure(generated)).toBe(true);
  });

  it("never makes a page of unknown or family content disclose", () => {
    expect(needsVisibleDisclosure({ origin: "unknown", uncertain: false, media: "image" })).toBe(false);
    expect(needsVisibleDisclosure({ origin: "user_original", uncertain: false, media: "image" })).toBe(false);
    expect(decideMarking({ origin: "unknown", uncertain: false, media: "image", embedded: true }).outcome).toBe("none");
  });

  it("is decided under a new rule version", () => {
    expect(MARKING_RULE_VERSION).toBe("2026-12-19.2");
  });
});

describe("the customer's message for a held file", () => {
  it("says the file is being prepared while the marking is under way", () => {
    for (const reason of ["no_decision", "pending", "processing", "marked_file_missing"]) {
      expect(classifyHold({ reason, exhausted: false, job: { status: "queued", waitsForApproval: false } })).toBe("preparing");
    }
  });

  it("says there is a delay after a failed attempt that will be repeated, or when the origin is still to be restored", () => {
    expect(classifyHold({ reason: "failed", exhausted: false, job: { status: "queued", waitsForApproval: false } })).toBe("delayed");
    expect(classifyHold({ reason: "provenance_recording_failed", exhausted: false, job: null })).toBe("delayed");
    expect(classifyHold({ reason: "applied", exhausted: false, job: null })).toBe("delayed");
  });

  it("says there is a delay for an earlier file that waits for the administration's approval", () => {
    expect(classifyHold({ reason: "pending", exhausted: false, job: { status: "queued", waitsForApproval: true } })).toBe("delayed");
  });

  it("says it failed when the attempts are used up, the job failed or a person must decide", () => {
    expect(classifyHold({ reason: "failed", exhausted: true, job: null })).toBe("failed");
    expect(classifyHold({ reason: "pending", exhausted: false, job: { status: "failed", waitsForApproval: false } })).toBe("failed");
    expect(classifyHold({ reason: "needs_review", exhausted: false, job: null })).toBe("failed");
  });

  it("travels through an error code and is read back", () => {
    expect(holdKindOf(new Error(holdCode("delayed")))).toBe("delayed");
    expect(holdKindOf("preparing")).toBe("preparing");
    expect(holdKindOf(new Error("card_delivery_unavailable"))).toBeNull();
  });
});
