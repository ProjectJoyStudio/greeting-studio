import { describe, expect, it } from "vitest";

import { parseDonationAmount, parsePublicState } from "./model";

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
  it("is closed and shows no reports link unless the server says otherwise", () => {
    const state = parsePublicState({ total_credits: 120, titles: {}, descriptions: {} });
    expect(state.open).toBe(false);
    expect(state.reportsPath).toBeNull();
    expect(state.totalCredits).toBe(120);
  });

  it("never accepts a reports link that leaves the website", () => {
    expect(parsePublicState({ reports_path: "//evil.example" }).reportsPath).toBeNull();
    expect(parsePublicState({ reports_path: "https://evil.example" }).reportsPath).toBeNull();
    expect(parsePublicState({ reports_path: "/charity-reports" }).reportsPath).toBe("/charity-reports");
  });
});
