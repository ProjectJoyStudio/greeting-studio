import { describe, expect, it } from "vitest";

import { clampCreditQuantity, creditPurchaseQuote } from "./purchase-rules";

describe("credit purchase rules", () => {
  it("accepts whole quantities from 10 to 1,000 at €0.50 per credit in EUR", () => {
    expect(creditPurchaseQuote(10)).toEqual({ credits: 10, amountCents: 500, currency: "EUR" });
    expect(creditPurchaseQuote(11)).toEqual({ credits: 11, amountCents: 550, currency: "EUR" });
    expect(creditPurchaseQuote(1000)).toEqual({ credits: 1000, amountCents: 50000, currency: "EUR" });
  });

  it("refuses quantities outside the range, fractions and non-numbers", () => {
    for (const value of [9, 1001, 0, -10, 10.5, Number.NaN, Number.POSITIVE_INFINITY, "20", null, undefined]) {
      expect(creditPurchaseQuote(value)).toBeNull();
    }
  });

  it("keeps the quantity control within 10–1,000 whole credits", () => {
    expect(clampCreditQuantity(9)).toBe(10);
    expect(clampCreditQuantity(1001)).toBe(1000);
    expect(clampCreditQuantity(10.4)).toBe(10);
  });
});
