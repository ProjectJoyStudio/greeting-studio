// Order 32: saved appearance, one colour for several backgrounds, engine fallback order and the
// rules that keep a setting from weakening a mandatory marking. Pure functions only.
import { describe, expect, it } from "vitest";
import { applyEngineSelection } from "./engine-selection";
import { engineOrder, type MarkingEngine } from "./engines";
import {
  DEFAULT_ICON_STYLE, DEFAULT_MARK_LOOK, euAiIconSvg, iconGeometry, iconStyleFor, safeIconStyle, safeMarkLook, toneForLuminances, visibleMarkPlacement,
} from "./icon";
import { markBox } from "./mark-tone";
import { REVIEW_RULE_VERSION, productHasReview } from "./policy.server";
import { MARKING_RULE_VERSION } from "./model";

describe("saved icon appearance", () => {
  it("keeps the default placement when nothing is saved", () => {
    expect(visibleMarkPlacement(2000, 1000)).toMatchObject({ corner: "bottom-right", size: 70, width: 70, x: 2000 - 25 - 70, y: 1000 - 25 - 70 });
  });
  it("applies size, margin and corner", () => {
    const p = visibleMarkPlacement(1000, 1000, { ...DEFAULT_ICON_STYLE, sizePercent: 10, marginPercent: 4, corner: "top-left" });
    expect(p).toMatchObject({ x: 40, y: 40, size: 100, width: 100 });
  });
  it("draws the wide official icons inside the picture", () => {
    const p = visibleMarkPlacement(300, 1200, { ...DEFAULT_ICON_STYLE, kind: "ai-generated", sizePercent: 12 });
    expect(p.x).toBeGreaterThanOrEqual(0);
    expect(p.x + p.width).toBeLessThanOrEqual(300);
    expect(p.width / p.height).toBeCloseTo(iconGeometry("ai-generated").aspect, 0);
  });
  it("refuses values outside the permitted limits", () => {
    expect(safeIconStyle({ sizePercent: 60, marginPercent: 0, corner: "middle", kind: "logo", tone: "red" })).toEqual({ ...DEFAULT_ICON_STYLE, sizePercent: 12, marginPercent: 1.5 });
    expect(safeMarkLook(null)).toEqual(DEFAULT_MARK_LOOK);
  });
  it("uses the specific official icons only for exactly generated or modified content", () => {
    const look = { ...DEFAULT_MARK_LOOK, specific: true };
    expect(iconStyleFor(look, "generated").kind).toBe("ai-generated");
    expect(iconStyleFor(look, "modified").kind).toBe("ai-modified");
    expect(iconStyleFor(look, "general").kind).toBe("ai");
    expect(iconStyleFor(DEFAULT_MARK_LOOK, "generated").kind).toBe("ai");
  });
  it("draws the solid variant fully opaque", () => {
    expect(euAiIconSvg("black", "AI", { ...DEFAULT_ICON_STYLE, solid: true })).toContain('opacity="1"');
  });
  it("places the overlay like the marked file", () => {
    const box = markBox(1, null, { ...DEFAULT_ICON_STYLE, corner: "top-left", marginPercent: 4, sizePercent: 10 });
    expect(box.x).toBeCloseTo(0.04);
    expect(box.y).toBeCloseTo(0.04);
    expect(box.w).toBeCloseTo(0.1);
  });
});

describe("one colour for several backgrounds", () => {
  it("keeps the single-background rule", () => {
    expect(toneForLuminances([1])).toBe("black");
    expect(toneForLuminances([0.01])).toBe("white");
  });
  it("chooses the colour that stays visible on every frame", () => {
    // Mostly dark frames with one bright frame: white would vanish on the bright one.
    expect(toneForLuminances([0.02, 0.03, 0.02, 0.9])).toBe("black");
  });
  it("falls back to the safe colour without samples", () => {
    expect(toneForLuminances([])).toBe("black");
  });
});

const engine = (id: string, extra: Partial<MarkingEngine> = {}): MarkingEngine => ({
  id, source: "project_joy", channel: "visible", media: ["image"], formats: ["png", "jpeg"], alters: true,
  availability: () => ({ available: true }),
  apply: async (file) => ({ file }),
  verify: async () => ({ verified: false }),
  ...extra,
});

describe("primary and backup engines", () => {
  const engines = [engine("a", { role: "primary" }), engine("b", { role: "backup" }), engine("w", { channel: "watermark" })];
  it("puts the chosen primary first and never offers an engine of another marking", () => {
    const ordered = engineOrder(applyEngineSelection(engines, { image: { primary: "b", backup: "a" } }), "visible", "image", null);
    expect(ordered.map((e) => e.id)).toEqual(["b", "a"]);
  });
  it("ignores a saved name that is not registered", () => {
    const ordered = engineOrder(applyEngineSelection(engines, { image: { primary: "gone", backup: null } }), "visible", "image", null);
    expect(ordered.map((e) => e.id)).toEqual(["a", "b"]);
  });
});

describe("stricter rules", () => {
  it("has its own rule version, so other decisions do not become stale", () => {
    expect(REVIEW_RULE_VERSION).not.toBe(MARKING_RULE_VERSION);
    expect(REVIEW_RULE_VERSION.length).toBeLessThanOrEqual(40);
  });
  it("applies only to the products it names", () => {
    const policy = { look: DEFAULT_MARK_LOOK, rules: { create_card: { image: "review" as const } }, rulesVersion: 1 };
    expect(productHasReview(policy, "create_card")).toBe(true);
    expect(productHasReview(policy, "pvg")).toBe(false);
    expect(productHasReview(null, "create_card")).toBe(false);
  });
});
