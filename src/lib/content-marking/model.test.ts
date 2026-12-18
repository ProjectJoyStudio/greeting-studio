import { describe, expect, it } from "vitest";
import { decideMarking, deriveOrigin, missingMarkings, publicMarkingClaims, releasable, type OriginState } from "./model";
import { euAiIconSvg, pickIconTone, visibleMarkPlacement } from "./icon";

const s = (origin: OriginState["origin"], uncertain = false): OriginState => ({ origin, uncertain });

describe("content origin from recorded operations", () => {
  it("records a generator's output as fully AI-generated", () => {
    expect(deriveOrigin(null, { kind: "ai_generate" })).toEqual(s("ai_generated"));
  });
  it("treats a plain upload as unknown and proven customer content as original", () => {
    expect(deriveOrigin(null, { kind: "user_content" })).toEqual(s("unknown"));
    expect(deriveOrigin(null, { kind: "user_content", established: true })).toEqual(s("user_original"));
  });
  it("turns substantially AI-changed customer content into AI-modified", () => {
    expect(deriveOrigin(s("user_original"), { kind: "ai_modify" })).toEqual(s("ai_modified"));
    expect(deriveOrigin(null, { kind: "ai_generate", sources: [s("user_original")] })).toEqual(s("ai_modified"));
  });
  it("records uncertainty when AI works on content of unknown origin", () => {
    expect(deriveOrigin(s("unknown"), { kind: "ai_modify" })).toEqual(s("ai_modified", true));
    expect(deriveOrigin(null, { kind: "ai_generate", sources: [s("unknown")] })).toEqual(s("ai_modified", true));
  });
  it("keeps the origin through standard editing and export", () => {
    expect(deriveOrigin(s("ai_generated"), { kind: "standard_edit" })).toEqual(s("ai_generated"));
    expect(deriveOrigin(s("user_original"), { kind: "standard_edit" })).toEqual(s("standard_edit"));
    expect(deriveOrigin(s("unknown"), { kind: "standard_edit" })).toEqual(s("unknown"));
    expect(deriveOrigin(s("mixed", true), { kind: "export" })).toEqual(s("mixed", true));
  });
  it("combines AI and customer content into mixed, and never promotes unknown content", () => {
    expect(deriveOrigin(null, { kind: "compose", sources: [s("ai_generated"), s("user_original")] })).toEqual(s("mixed"));
    expect(deriveOrigin(null, { kind: "compose", sources: [s("ai_generated"), s("unknown")] })).toEqual(s("mixed", true));
    expect(deriveOrigin(null, { kind: "compose", sources: [s("user_original"), s("unknown")] })).toEqual(s("unknown"));
    expect(deriveOrigin(null, { kind: "compose", sources: [s("ai_generated"), s("ai_generated")] })).toEqual(s("ai_generated"));
  });
});

describe("marking decision", () => {
  it("requires all three markings for AI-generated pictures", () => {
    const d = decideMarking({ ...s("ai_generated"), media: "image" });
    expect([d.outcome, d.visible, d.watermark, d.credentials, d.disclosure]).toEqual(["mark", "required", "required", "required", "generated"]);
  });
  it("does not label unknown uploads or standard edits as AI", () => {
    expect(decideMarking({ ...s("unknown"), media: "image" }).outcome).toBe("none");
    expect(decideMarking({ ...s("standard_edit"), media: "video" }).outcome).toBe("none");
  });
  it("applies the general disclosure and records uncertainty", () => {
    const d = decideMarking({ ...s("ai_modified", true), media: "image" });
    expect([d.outcome, d.disclosure, d.uncertain]).toEqual(["mark", "general", true]);
  });
  it("does not duplicate a verified marking but still requires the others", () => {
    const d = decideMarking({ ...s("ai_generated"), media: "image", existing: { credentials: { status: "verified", by: "provider", indicatesAi: true } } });
    expect([d.visible, d.watermark, d.credentials]).toEqual(["required", "required", "present"]);
    const claimed = decideMarking({ ...s("ai_generated"), media: "image", existing: { watermark: { status: "claimed", by: "provider" } } });
    expect(claimed.watermark).toBe("required");
  });
  it("has no picture icon for sound and sends undecidable cases to review", () => {
    expect(decideMarking({ ...s("ai_generated"), media: "audio" }).visible).toBe("not_applicable");
    expect(decideMarking({ ...s("ai_generated"), media: "text" }).outcome).toBe("review");
    expect(decideMarking({ ...s("unknown"), media: "image", existing: { credentials: { status: "verified", by: "external", indicatesAi: true } } }).outcome).toBe("review");
  });
  it("never lets a visible icon replace machine-readable marking", () => {
    const d = decideMarking({ ...s("ai_generated"), media: "image" });
    expect(missingMarkings(d, { visible: { verified: true } })).toEqual(["watermark", "credentials"]);
    expect(releasable(d, { visible: { verified: true }, watermark: { verified: true }, credentials: { verified: true } })).toBe(true);
    expect(releasable(decideMarking({ ...s("ai_generated"), media: "text" }))).toBe(false);
  });
  it("puts no personal data into the public statement", () => {
    const claims = publicMarkingClaims(decideMarking({ ...s("mixed"), media: "video" }), new Date("2026-12-18T00:00:00Z"));
    expect(Object.keys(claims ?? {}).sort()).toEqual(["aiInvolved", "digitalSourceType", "disclosure", "markedAt", "producer", "ruleVersion"]);
    expect(publicMarkingClaims(decideMarking({ ...s("unknown"), media: "image" }), new Date())).toBeNull();
  });
});

describe("default visible icon", () => {
  it("sits in the bottom-right corner inside the picture", () => {
    const p = visibleMarkPlacement(2000, 1000);
    expect(p.size).toBe(70);
    expect(p.x + p.size).toBe(2000 - 25);
    expect(p.y + p.size).toBe(1000 - 25);
    const small = visibleMarkPlacement(60, 60);
    expect(small.size).toBe(20);
    expect(small.x).toBeGreaterThanOrEqual(0);
  });
  it("picks black on light and white on dark backgrounds", () => {
    expect(pickIconTone([255, 255, 255, 255])).toBe("black");
    expect(pickIconTone([10, 10, 20, 255])).toBe("white");
    expect(pickIconTone([0, 0, 0, 0])).toBe("black");
  });
  it("draws the disc at 50% opacity", () => {
    expect(euAiIconSvg("white")).toContain('fill="#fff" fill-rule="evenodd" opacity="0.5"');
  });
});
