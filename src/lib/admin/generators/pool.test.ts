import { describe, expect, it } from "vitest";
import { defaultGeneratorSettings, generatorChanges, mergeGeneratorSettings } from "./settings";

const FN = "greeting_cards.image";

describe("additional generators of one function", () => {
  it("keeps a configuration saved before additional generators existed exactly as it was", () => {
    const stored = { functions: { [FN]: { primary: "flux_schnell", backup: "rw_krea2_medium_turbo", autoFailover: true, loadDistribution: false } } };
    const fn = mergeGeneratorSettings(stored).functions[FN]!;
    expect(fn).toMatchObject({ primary: "flux_schnell", backup: "rw_krea2_medium_turbo", autoFailover: true, additional: [] });
  });

  it("lists a generator once and never repeats the primary", () => {
    const stored = { functions: { [FN]: { primary: "flux_schnell", backup: null, autoFailover: false, loadDistribution: false, additional: ["flux_schnell", "rw_krea2_medium_turbo", "rw_krea2_medium_turbo", "no_such_engine"] } } };
    expect(mergeGeneratorSettings(stored).functions[FN]!.additional).toEqual(["rw_krea2_medium_turbo"]);
  });

  it("never switches a generator on by placing it on a card", () => {
    const stored = { generators: { rw_krea2_medium_turbo: { enabled: false, parallel: "auto" } }, functions: { [FN]: { primary: "flux_schnell", backup: null, autoFailover: false, loadDistribution: false, additional: ["rw_krea2_medium_turbo"] } } };
    expect(mergeGeneratorSettings(stored).generators["rw_krea2_medium_turbo"]!.enabled).toBe(false);
  });

  it("marks pool changes as Super Admin only and records priority changes", () => {
    const before = defaultGeneratorSettings();
    const candidates = Object.keys(before.generators);
    const [a, b] = [candidates[0]!, candidates[1]!];
    before.functions[FN]!.additional = [a, b];
    const after = structuredClone(before);
    after.functions[FN]!.additional = [b, a];
    expect(generatorChanges(before, after)).toEqual([
      expect.objectContaining({ action: "priority", target: FN, superAdminOnly: true }),
    ]);
  });
});
