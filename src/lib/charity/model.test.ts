import { describe, expect, it } from "vitest";

import { collectionProgress, collectionRemaining, donationPrerequisites, parseDonationAmount, parsePublicState } from "./model";

describe("donation amount", () => {
  it("accepts any whole number of credits up to the available balance", () => {
    expect(parseDonationAmount("1", 40)).toEqual({ ok: true, credits: 1 });
    expect(parseDonationAmount(" 40 ", 40)).toEqual({ ok: true, credits: 40 });
  });

  it("refuses more than the available balance", () => {
    expect(parseDonationAmount("41", 40)).toEqual({ ok: false, error: "over_balance" });
  });

  it("refuses zero, negative, fractional and empty amounts", () => {
    expect(parseDonationAmount("0", 40)).toEqual({ ok: false, error: "too_small" });
    expect(parseDonationAmount("-5", 40)).toEqual({ ok: false, error: "not_whole" });
    expect(parseDonationAmount("2.5", 40)).toEqual({ ok: false, error: "not_whole" });
    expect(parseDonationAmount("", 40)).toEqual({ ok: false, error: "empty" });
  });
});

describe("public charity state", () => {
  it("is closed and has no target unless the server says otherwise", () => {
    const state = parsePublicState({ collection_credits: 120, titles: {}, descriptions: {} });
    expect(state.open).toBe(false);
    expect(state.collectionTarget).toBeNull();
    expect(state.collectionCredits).toBe(120);
  });

  it("shows the current collection, not the lifetime total", () => {
    const state = parsePublicState({ total_credits: 25_000, collection_credits: 40, collection_target: 10_000 });
    expect(state.collectionCredits).toBe(40);
    expect(state.collectionTarget).toBe(10_000);
  });
});

describe("collection target", () => {
  it("is a threshold, not a limit: 9,990 + 15 towards 10,000 holds 10,005 and shows a full indicator", () => {
    expect(collectionProgress(9_990, 10_000)).toBe(99);
    expect(collectionProgress(10_005, 10_000)).toBe(100);
    expect(collectionRemaining(9_990, 10_000)).toBe(10);
    expect(collectionRemaining(10_005, 10_000)).toBe(0);
  });

  it("shows no progress while no target is set", () => {
    expect(collectionProgress(50, null)).toBeNull();
    expect(collectionRemaining(50, null)).toBeNull();
  });
});

describe("donation prerequisites", () => {
  it("names the value of a credit, the target, the switch and the owner's authorization separately", () => {
    expect(donationPrerequisites({ rateEur: "0.05", collectionTarget: 10_000, enabled: true, ownerAuthorized: false }))
      .toEqual({ rate: true, target: true, enabled: true, owner: false });
    expect(donationPrerequisites({ rateEur: null, collectionTarget: null, enabled: false, ownerAuthorized: false }))
      .toEqual({ rate: false, target: false, enabled: false, owner: false });
  });
});
