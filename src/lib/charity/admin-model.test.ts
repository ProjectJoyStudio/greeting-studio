import { describe, expect, it } from "vitest";

import {
  creditsReconcile, donationsCsv, missingForPublication, originalAmount, parseConfirmedCredits, rangeBounds, EMPTY_REPORT,
  type AdminDonation, type CharityStats,
} from "./admin-model";

const lifetime = (patch: Partial<CharityStats["lifetime"]>): CharityStats["lifetime"] => ({
  current_credits: 0, awaiting_credits: 0, transferred_credits: 0, completed_collections: 0,
  total_credits: 0, total_donations: 0, total_donors: 0, total_amount_eur: "0", ...patch,
});

describe("statistics reconciliation", () => {
  it("current, awaiting-transfer and transferred credits add up to the total without duplication", () => {
    expect(creditsReconcile(lifetime({ current_credits: 40, awaiting_credits: 6_005, transferred_credits: 4_000, total_credits: 10_045 }))).toBe(true);
    expect(creditsReconcile(lifetime({ current_credits: 40, awaiting_credits: 10_005, transferred_credits: 4_000, total_credits: 10_045 }))).toBe(false);
  });
});

describe("transfer confirmation", () => {
  it("accepts a part or the whole of what is still unconfirmed", () => {
    expect(parseConfirmedCredits("4000", 10_005)).toEqual({ ok: true, credits: 4_000 });
    expect(parseConfirmedCredits("10005", 10_005)).toEqual({ ok: true, credits: 10_005 });
  });

  it("never lets the same credits be confirmed twice", () => {
    expect(parseConfirmedCredits("6006", 6_005)).toEqual({ ok: false, error: "over_remaining" });
  });

  it("refuses empty, zero and fractional amounts", () => {
    expect(parseConfirmedCredits("", 100)).toEqual({ ok: false, error: "empty" });
    expect(parseConfirmedCredits("0", 100)).toEqual({ ok: false, error: "not_whole" });
    expect(parseConfirmedCredits("12.5", 100)).toEqual({ ok: false, error: "not_whole" });
  });
});

describe("period filters", () => {
  const now = new Date(2026, 11, 19, 15, 30); // Saturday 19 December 2026, local time
  it("starts today at local midnight and the week on Monday", () => {
    expect(rangeBounds("today", "", "", now)).toEqual({ from: new Date(2026, 11, 19).toISOString(), to: null });
    expect(rangeBounds("week", "", "", now).from).toBe(new Date(2026, 11, 14).toISOString());
  });

  it("starts the month and the year on their first day and leaves all time unbounded", () => {
    expect(rangeBounds("month", "", "", now).from).toBe(new Date(2026, 11, 1).toISOString());
    expect(rangeBounds("year", "", "", now).from).toBe(new Date(2026, 0, 1).toISOString());
    expect(rangeBounds("all", "", "", now)).toEqual({ from: null, to: null });
  });

  it("includes the whole last day of a custom range", () => {
    expect(rangeBounds("custom", "2026-12-01", "2026-12-05", now)).toEqual({
      from: new Date(2026, 11, 1).toISOString(), to: new Date(2026, 11, 6).toISOString(),
    });
  });
});

describe("public report", () => {
  it("cannot be published without title, foundation, country, date, amount, currency and purpose", () => {
    expect(missingForPublication(EMPTY_REPORT)).toEqual(["title", "foundation", "country", "transfer_date", "amount", "currency", "purpose"]);
  });

  it("needs no confirmed result: the purpose alone is enough", () => {
    expect(missingForPublication({
      ...EMPTY_REPORT, titles: { en: "Winter aid" }, foundation: "Example Foundation", country: "PL", transfer_date: "2026-12-01",
      amount: "500.00", currency: "EUR", purposes: { en: "Warm clothes" },
    })).toEqual([]);
  });

  it("shows the amount in its original currency without rounding or conversion", () => {
    expect(originalAmount("1234.5", "PLN", "en")).toBe("1,234.50 PLN");
    expect(originalAmount("500", "EUR", "en")).toBe("500 EUR");
  });
});

describe("accounting export", () => {
  it("writes the recorded rate and equivalent of each donation unchanged", () => {
    const row: AdminDonation = {
      id: "d1", user_id: "u1", credits: 15, from_purchased: 10, from_bonus: 5, origin: { bonus_balance_origin: "not_established" },
      rate_eur: "0.050000", amount_eur: "0.75", status: "completed", is_test: false, purchased_txn_id: "p1", bonus_txn_id: "b1",
      created_at: "2026-12-19T10:00:00+00:00", collection_id: "c1", collection_number: 3,
    };
    const lines = donationsCsv([row]).replace("\uFEFF", "").trim().split("\r\n");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe("d1,u1,2026-12-19T10:00:00+00:00,15,10,5,not_established,0.050000,0.75,completed,no,3,p1,b1");
  });
});
