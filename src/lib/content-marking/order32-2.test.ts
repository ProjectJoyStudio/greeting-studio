// Order 32.2: the visible icon of a composed page follows recorded origin and documented
// purpose, not placement alone; and the rate of an estimate is the one saved with the run.
import { describe, expect, it } from "vitest";
import { decideMarking, derivePurpose, pageDisclosure, PURPOSE_UNESTABLISHED } from "./model";

describe("the visible disclosure of a composed page", () => {
  it("is not shown for generated material recorded as decoration, wherever it is placed", () => {
    expect(pageDisclosure([{ role: "decoration", discloses: true, purpose: "decoration" }, { role: "content", discloses: true, purpose: "decoration" }])).toBe("none");
  });
  it("is kept for content that needs it, also when it is used as a background or decoration", () => {
    expect(pageDisclosure([{ role: "decoration", discloses: true, purpose: "content" }])).toBe("required");
    expect(pageDisclosure([{ role: "content", discloses: true, purpose: "content" }])).toBe("required");
  });
  it("uses the uncertainty rule for unestablished purpose regardless of placement", () => {
    expect(pageDisclosure([{ role: "decoration", discloses: true, purpose: null }])).toBe("uncertain");
    expect(pageDisclosure([{ role: "content", discloses: true, purpose: null }])).toBe("uncertain");
  });
  it("is not shown for parts the central rules do not disclose (family photos, unknown origin)", () => {
    expect(pageDisclosure([{ role: "content", discloses: false, purpose: null }, { role: "decoration", discloses: false, purpose: null }])).toBe("none");
  });
});

describe("the documented purpose of an item", () => {
  it("is what the creating code recorded", () => {
    expect(derivePurpose(null, "decoration", [])).toBe("decoration");
    expect(derivePurpose(null, null, [])).toBe(null);
  });
  it("follows the item it was made from, and content stays content", () => {
    expect(derivePurpose(null, null, ["decoration"])).toBe("decoration");
    expect(derivePurpose(null, "decoration", ["content"])).toBe("content");
    expect(derivePurpose(null, "decoration", [null])).toBe(null);
    expect(derivePurpose({ purpose: "content" }, "decoration", [])).toBe("content");
  });
  it("is left as it was by an operation that says nothing about it", () => {
    expect(derivePurpose({ purpose: "decoration" }, null, [])).toBe("decoration");
  });
});

describe("the decision of a part of a composed page", () => {
  it("keeps the machine-readable markings and records why the page discloses or not", () => {
    const part = decideMarking({ origin: "ai_generated", uncertain: false, media: "image", embedded: true, purpose: null });
    expect(part.visible).toBe("not_required");
    expect(part.watermark).toBe("required");
    expect(part.credentials).toBe("required");
    expect(part.reasons).toContain(PURPOSE_UNESTABLISHED);
    expect(decideMarking({ origin: "ai_generated", uncertain: false, media: "image", embedded: true, purpose: "decoration" }).reasons).toContain("purpose_decoration_recorded");
  });
});
