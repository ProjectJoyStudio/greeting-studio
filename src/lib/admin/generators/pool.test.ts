import { describe, expect, it } from "vitest";
import { defaultGeneratorSettings, dispatchPool, generatorChanges, mergeGeneratorSettings, usableCapacity } from "./settings";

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

  it("asks for the reserve permission on pool changes and records priority changes", () => {
    const before = defaultGeneratorSettings();
    const candidates = Object.keys(before.generators);
    const [a, b] = [candidates[0]!, candidates[1]!];
    before.functions[FN]!.additional = [a, b];
    const after = structuredClone(before);
    after.functions[FN]!.additional = [b, a];
    expect(generatorChanges(before, after)).toEqual([
      expect.objectContaining({ action: "priority", target: FN, permission: "generator_reserves" }),
    ]);
  });

  it("starts a newly added reserve without load participation", () => {
    const stored = { functions: { [FN]: { primary: "flux_schnell", backup: null, autoFailover: true, loadDistribution: true, additional: ["rw_krea2_medium_turbo"], participating: [] } } };
    const settings = mergeGeneratorSettings(stored);
    expect(settings.functions[FN]!.participating).toEqual([]);
    expect(dispatchPool(settings.functions[FN]!, settings.generators)).toEqual(["flux_schnell"]);
  });

  it("keeps reserves saved before the checkbox existed in the pool they already shared", () => {
    const stored = { functions: { [FN]: { primary: "flux_schnell", backup: null, autoFailover: false, loadDistribution: true, additional: ["rw_krea2_medium_turbo"] } } };
    expect(mergeGeneratorSettings(stored).functions[FN]!.participating).toEqual(["rw_krea2_medium_turbo"]);
  });

  it("keeps participation separate per function", () => {
    const settings = defaultGeneratorSettings();
    const [a, b] = Object.keys(settings.functions);
    const key = "rw_krea2_medium_turbo";
    settings.functions[a!]!.additional = [key];
    settings.functions[a!]!.participating = [key];
    settings.functions[b!]!.additional = [key];
    expect(dispatchPool(settings.functions[a!]!, settings.generators)).toContain(key);
    expect(dispatchPool(settings.functions[b!]!, settings.generators)).not.toContain(key);
  });

  it("gives an archived model no new jobs", () => {
    const settings = defaultGeneratorSettings();
    const fn = settings.functions[FN]!;
    settings.generators[fn.primary!]!.archived = true;
    expect(dispatchPool(fn, settings.generators)).toEqual([]);
  });

  it("uses maximum minus spare slots and never leaves a generator without a place", () => {
    expect(usableCapacity({ parallel: 5, reserve: 1 })).toBe(4);
    expect(usableCapacity({ parallel: "auto", reserve: 0 })).toBeNull();
    const stored = { generators: { flux_schnell: { enabled: true, parallel: 1, reserve: 1 } } };
    const entry = mergeGeneratorSettings(stored).generators["flux_schnell"]!;
    expect(entry.reserve).toBe(0);
    expect(usableCapacity(entry)).toBe(1);
  });

  it("asks for separate permissions on participation and capacity changes", () => {
    const before = defaultGeneratorSettings();
    const key = "rw_krea2_medium_turbo";
    before.functions[FN]!.additional = [key];
    const after = structuredClone(before);
    after.functions[FN]!.participating = [key];
    after.generators[key]!.parallel = 3;
    const changes = generatorChanges(before, after);
    expect(changes).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: "participation", permission: "generator_participation" }),
      expect.objectContaining({ action: "capacity", permission: "generator_capacity" }),
    ]));
  });
});
