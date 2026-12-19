import { describe, expect, it } from "vitest";

import {
  creditsReconcile, donationsCsv, effectiveConfirmed, missingForPublication, originalAmount, pageCount, parseConfirmedCredits, rangeBounds,
  transferStatusOf, EMPTY_REPORT,
  type AdminDonation, type CharityStats,
} from "./admin-model";
import { COUNTRY_CODES, CURRENCY_CODES, codeOptions } from "./reference-data";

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

describe("correction of a mistaken confirmation (Order 34.2)", () => {
  const confirmation = (credits: number, corrected: boolean) =>
    ({ credits, correction: corrected ? { id: "x", reason: "typing error", corrected_at: "2026-12-19T10:00:00Z", corrected_by: "a" } : null });

  it("returns the mistaken credits to awaiting transfer and lets the right amount be confirmed", () => {
    // 10,000 was confirmed instead of 1,000: after the correction and the new confirmation only 1,000 counts.
    expect(effectiveConfirmed([confirmation(10_000, true), confirmation(1_000, false)])).toBe(1_000);
    expect(effectiveConfirmed([confirmation(10_000, true)])).toBe(0);
  });

  it("recalculates the collection's transfer status from what is still confirmed", () => {
    expect(transferStatusOf(10_005, 10_005)).toBe("transferred");
    expect(transferStatusOf(10_005, 1_000)).toBe("partially_transferred");
    expect(transferStatusOf(10_005, 0)).toBe("awaiting_transfer");
  });
});

describe("country and currency lists (Order 34.2)", () => {
  it("stores two-letter country codes and three-letter currency codes, each once", () => {
    expect(COUNTRY_CODES.every((c) => /^[A-Z]{2}$/.test(c))).toBe(true);
    expect(CURRENCY_CODES.every((c) => /^[A-Z]{3}$/.test(c))).toBe(true);
    expect(new Set(COUNTRY_CODES).size).toBe(COUNTRY_CODES.length);
    expect(new Set(CURRENCY_CODES).size).toBe(CURRENCY_CODES.length);
  });

  it("keeps a previously saved value that is not in the reference list", () => {
    expect(codeOptions("currency", "en", "HRK").some((o) => o.code === "HRK")).toBe(true);
    expect(codeOptions("country", "en", "PL").filter((o) => o.code === "PL")).toHaveLength(1);
  });

  it("names a country in the reader's language and keeps the code as the value", () => {
    expect(codeOptions("country", "en").find((o) => o.code === "PL")?.name).toBe("Poland");
    expect(codeOptions("country", "de").find((o) => o.code === "PL")?.name).toBe("Polen");
  });
});

describe("report pages (Order 34.2)", () => {
  it("reaches every report: the last page holds the remainder", () => {
    expect(pageCount(0, 10)).toBe(1);
    expect(pageCount(200, 10)).toBe(20);
    expect(pageCount(201, 10)).toBe(21);
  });
});
