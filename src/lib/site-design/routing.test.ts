import { describe, expect, it } from "vitest";
import { unknownCapabilities, type ModelCapabilities } from "./capabilities";
import { backgroundOwned, backgroundVerdict, type GeneratorCandidate } from "./model";
import { planGeneration, taskRequirements, validateResult, type TaskInput } from "./routing";

const cap = (key: string, patch: Partial<ModelCapabilities>): ModelCapabilities => ({
  ...unknownCapabilities(key), source: "provider_schema",
  aspects: { "1:1": "supported", "16:9": "supported", "9:16": "unsupported", "4:3": "unsupported", "3:4": "unsupported", "3:2": "unsupported", "2:3": "unsupported" },
  formats: { png: "supported", jpg: "supported", webp: "unsupported" }, formatValues: { png: "png", jpg: "jpg" }, ...patch,
});
const model = (key: string, patch: Partial<GeneratorCandidate> = {}, caps: Partial<ModelCapabilities> = {}): GeneratorCandidate => ({
  key, label: key, costUsd: null, provider: "Replicate", assigned: null, restricted: false, inService: true, capabilities: cap(key, caps), ...patch,
});
const input = (patch: Partial<TaskInput>): TaskInput => ({ task: "element", aspect: "auto", format: "auto", transparency: "local", size: "standard", quality: "balanced", count: 1, ...patch });
const requirements = (patch: Partial<TaskInput>) => {
  const built = taskRequirements(input(patch));
  if ("clarify" in built) throw new Error("clarify");
  return built.requirements;
};
const auto = { mayUseUnassigned: true, manualKey: null, acceptUnverified: false };

describe("task requirements", () => {
  it("asks how transparency should be handled before a decoration is planned", () => {
    expect(taskRequirements(input({ transparency: null }))).toEqual({ clarify: "transparency" });
  });
  it("treats a website background as opaque whatever was ticked", () => {
    expect(requirements({ task: "background", transparency: "native" }).transparency).toBe("none");
  });
  it("refuses the contradiction of a transparent JPG", () => {
    expect(taskRequirements(input({ transparency: "native", format: "jpg" }))).toEqual({ clarify: "format" });
  });
});

describe("automatic model matching", () => {
  it("does not pick the configured main model when it cannot serve the request", () => {
    const main = model("main", { assigned: "primary" }, { aspects: { ...cap("x", {}).aspects, "16:9": "unsupported" } });
    const other = model("other");
    const plan = planGeneration(requirements({ task: "background" }), [main, other], auto);
    expect(plan.primary?.key).toBe("other");
    expect(plan.fallbacks).toEqual([]);
  });
  it("never treats an unconfirmed model as compatible", () => {
    const unknown: GeneratorCandidate = { ...model("unknown"), capabilities: unknownCapabilities("unknown") };
    const plan = planGeneration(requirements({ format: "png" }), [unknown], auto);
    expect(plan.primary).toBeNull();
    expect(plan.blocker).toBe("no_compatible");
  });
  it("sends nothing when transparency from the model is required and no model states it", () => {
    const plan = planGeneration(requirements({ transparency: "native" }), [model("a")], auto);
    expect(plan.primary).toBeNull();
    expect(plan.blocker).toBe("transparency_unavailable");
  });
  it("keeps restricted, switched-off and unassigned models out", () => {
    const plan = planGeneration(requirements({}), [model("r", { restricted: true }), model("off", { inService: false }), model("free")], { ...auto, mayUseUnassigned: false });
    expect(plan.primary).toBeNull();
    expect(plan.excluded.map((e) => e.reason).sort()).toEqual(["not_assigned", "out_of_service", "restricted"]);
  });
  it("prefers the cheapest compatible model for the economical preference", () => {
    const plan = planGeneration(requirements({ quality: "economy" }), [model("dear", { costUsd: 0.2, assigned: "primary" }), model("cheap", { costUsd: 0.01 })], auto);
    expect(plan.primary?.key).toBe("cheap");
    expect(plan.fallbacks.map((f) => f.key)).toEqual(["dear"]);
  });
  it("needs acceptance when the asked output size is not offered", () => {
    const plan = planGeneration(requirements({ size: "largest" }), [model("a")], auto);
    expect(plan.primary?.resolution).toBeNull();
    expect(plan.needsAcceptance).toBe(true);
  });
});

describe("returned file check", () => {
  const expected = { aspect: "16:9" as const, format: "png" as const, formatMandatory: true, alphaMandatory: true };
  it("reports a white-background JPG as neither the format nor transparent", () => {
    expect(validateResult(expected, { type: "jpeg", width: 1600, height: 900, hasAlpha: false })).toEqual(["format", "alpha"]);
  });
  it("reports proportions outside the tolerance", () => {
    expect(validateResult({ ...expected, alphaMandatory: false }, { type: "png", width: 1024, height: 1024, hasAlpha: true })).toEqual(["aspect"]);
  });
});

describe("background removal eligibility", () => {
  const id = "c237c045-c10b-477f-b276-d3c5ac95c027";
  it("owns only its own file in the studio's backgrounds folder", () => {
    expect(backgroundOwned({ id, kind: "background", bucket: "r2", status: "ready", path: `system/site-design/backgrounds/${id}.png` })).toBe(true);
    expect(backgroundOwned({ id, kind: "background", bucket: "r2", status: "ready", path: "system/decorations/heart.svg" })).toBe(false);
    expect(backgroundOwned({ id, kind: "background", bucket: "user-greeting-cards", status: "ready", path: `system/site-design/backgrounds/${id}.png` })).toBe(false);
  });
  it("blocks removal while anything refers to the background or ownership is uncertain", () => {
    expect(backgroundVerdict({ owned: true, references: 1, removal: null, leaseActive: false })).toBe("in_use");
    expect(backgroundVerdict({ owned: false, references: 0, removal: null, leaseActive: false })).toBe("ownership_uncertain");
    expect(backgroundVerdict({ owned: true, references: 0, removal: null, leaseActive: false })).toBe("eligible");
    expect(backgroundVerdict({ owned: true, references: 0, removal: "partial", leaseActive: false })).toBe("partial");
  });
});
