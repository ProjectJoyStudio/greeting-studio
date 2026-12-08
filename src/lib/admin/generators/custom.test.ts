import { describe, expect, it } from "vitest";
import { functionsWith, modelIdProblem, type CustomGeneratorRecord } from "./custom";
import { mergeGeneratorSettings } from "./settings";

const model = (over: Partial<CustomGeneratorRecord> = {}): CustomGeneratorRecord => ({
  key: "cx_0123456789abcdef", provider: "Replicate", model: "vendor/new-image", displayName: "New image",
  capability: "image", contract: "replicate_image", functions: ["greeting_cards.image"],
  active: false, retired: false, costUsd: null, source: "manual", profile: null, ...over,
});

describe("administrator-added generators", () => {
  it("stored settings can never switch an added model on", () => {
    const merged = mergeGeneratorSettings({ generators: { cx_0123456789abcdef: { enabled: true, parallel: 3 } } }, [model()]);
    expect(merged.generators["cx_0123456789abcdef"]).toEqual({ enabled: false, parallel: 3 });
  });
  it("offers a model only to assigned functions its adapter can run", () => {
    const fns = functionsWith([model({ functions: ["greeting_cards.image", "live_cards.animation"] })]);
    const has = (id: string) => fns.find((f) => f.id === id)!.candidates.some((c) => c.key === "cx_0123456789abcdef");
    expect(has("greeting_cards.image")).toBe(true);
    expect(has("live_cards.animation")).toBe(false);
    expect(has("live_cards.start_image")).toBe(false);
  });
  it("drops a retired model from routing and keeps a selectable one", () => {
    const stored = { functions: { "greeting_cards.image": { primary: "cx_0123456789abcdef", backup: null } } };
    expect(mergeGeneratorSettings(stored, [model({ active: true })]).functions["greeting_cards.image"]!.primary).toBe("cx_0123456789abcdef");
    expect(mergeGeneratorSettings(stored, [model({ retired: true })]).functions["greeting_cards.image"]!.primary).toBeNull();
  });
  it("accepts provider identifiers and refuses URLs", () => {
    expect(modelIdProblem("Replicate", "black-forest-labs/flux-2-pro")).toBeNull();
    expect(modelIdProblem("Runware", "bfl:5@1")).toBeNull();
    expect(modelIdProblem("Replicate", "https://evil.example/x")).toBe("model_id_invalid");
    expect(modelIdProblem("Replicate", "a/../b")).toBe("model_id_invalid");
  });
});
