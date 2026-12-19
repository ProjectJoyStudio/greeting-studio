// Order 33.1.1: what a product hands to the expense record. Unknown costs carry no amount, so
// they can never be read as zero; a rate is kept only with the estimate it produced.
import { describe, expect, it } from "vitest";
import { expensePayload } from "./operations.server";

describe("expensePayload", () => {
  it("records a provider-stated cost as reported, with its currency", () => {
    const p = expensePayload({ source: "voice", key: "k1", provider: "Runware", cost: { amount: 0.004, currency: "USD", basis: "reported" } });
    expect(p).toMatchObject({ amount: 0.004, currency: "USD", basis: "reported" });
    expect(p).not.toHaveProperty("rate");
  });
  it("keeps the rate with an estimate", () => {
    const p = expensePayload({ source: "live_card_image", key: "k2", cost: { amount: 0.01, currency: "USD", basis: "estimated", rate: 0.01, rateUnit: "picture" } });
    expect(p).toMatchObject({ basis: "estimated", rate: 0.01, rate_unit: "picture" });
  });
  it("leaves an unknown cost without an amount, never zero", () => {
    const p = expensePayload({ source: "live_card_image", key: "k3", cost: null });
    expect(p).not.toHaveProperty("amount");
    expect(p).not.toHaveProperty("currency");
  });
  it("does not accept an amount without a valid currency", () => {
    const p = expensePayload({ source: "voice", key: "k4", cost: { amount: 1, currency: "usd?", basis: "reported" } });
    expect(p).not.toHaveProperty("amount");
  });
  it("lets the database price translation characters and rendering seconds from the stored rate", () => {
    expect(expensePayload({ source: "translation", key: "k5", quantity: 346, unit: "character", priceFrom: "translation_settings" }))
      .toMatchObject({ price_from: "translation_settings", quantity: 346 });
    const mp4 = expensePayload({ source: "create_card_mp4", key: "job", quantity: 12.5, unit: "second", priceFrom: "account_second", cost: { amount: 9, currency: "USD", basis: "reported" } });
    expect(mp4).toMatchObject({ price_from: "account_second", quantity: 12.5 });
    expect(mp4).not.toHaveProperty("amount");
  });
});
