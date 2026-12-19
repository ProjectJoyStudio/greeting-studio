// Order 33.1 rules of Provider Finance Management that live in browser-safe code.
// Written with the order; not run, because the owner forbade test runs for this order.
import { describe, expect, it } from "vitest";
import { adjustmentSchema, calcDoubts, groupExpenses, periodBounds, topUpSchema, type CalcInfo, type ExpenseRow } from "./model";

const row = (over: Partial<ExpenseRow>): ExpenseRow => ({
  accountId: "a", providerKey: "runware", service: "model", product: "pvg", source: "pvg_video", basis: "reported",
  currency: "USD", unit: null, covered: false, operations: 1, amount: 1, quantity: null, ...over,
});
const calc = (over: Partial<CalcInfo>): CalcInfo => ({
  baseKind: "manual", baseAmount: 100, baseAt: "2026-12-01T00:00:00.000Z", linked: true, topups: 0, topupsCount: 0, topupsOther: 0,
  adjustments: 0, adjustmentsCount: 0, summaries: 0, summariesCount: 0, summariesOther: 0, operations: 0, operationsCount: 0,
  estimatedCount: 0, unknownCount: 0, otherCount: 0, amount: 100, ...over,
});

describe("expenses", () => {
  it("keeps provider-reported costs, estimates and unknown costs apart", () => {
    const [group] = groupExpenses([
      row({ basis: "reported", amount: 2, operations: 2 }),
      row({ basis: "estimated", amount: 3, operations: 1 }),
      row({ basis: "unknown", amount: null, currency: null, operations: 4 }),
    ], "provider");
    expect(group?.money).toEqual([{ currency: "USD", reported: 2, estimated: 3 }]);
    expect(group?.unknown).toBe(4);
    expect(group?.operations).toBe(7);
  });
  it("never adds amounts of different currencies", () => {
    const [group] = groupExpenses([row({ amount: 2 }), row({ amount: 5, currency: "EUR" })], "provider");
    expect(group?.money).toEqual([{ currency: "USD", reported: 2, estimated: null }, { currency: "EUR", reported: 5, estimated: null }]);
  });
  it("does not add operations that are inside a provider expense total", () => {
    const [group] = groupExpenses([row({ amount: 2 }), row({ amount: 9, covered: true, operations: 3 })], "provider");
    expect(group?.money).toEqual([{ currency: "USD", reported: 2, estimated: null }]);
    expect(group?.covered).toBe(3);
  });
  it("leaves a group without recorded costs with no amount instead of a zero", () => {
    const [group] = groupExpenses([row({ basis: "unknown", amount: null, currency: null })], "product");
    expect(group?.money).toEqual([]);
  });
  it("bounds the previous month in UTC", () => {
    expect(periodBounds("prev_month", "2026-12-19T13:00:00.000Z")).toEqual({ from: "2026-11-01T00:00:00.000Z", to: "2026-12-01T00:00:00.000Z" });
    expect(periodBounds("all", "2026-12-19T13:00:00.000Z")).toEqual({ from: null, to: null });
  });
});

describe("calculated balance", () => {
  it("is exact only when every part was known", () => {
    expect(calcDoubts(calc({}))).toEqual([]);
    expect(calcDoubts(calc({ unknownCount: 2 }))).toEqual(["unknown"]);
    expect(calcDoubts(calc({ estimatedCount: 1, topupsOther: 1, linked: false }))).toEqual(["estimated", "other_currency", "not_linked"]);
  });
});

describe("entries", () => {
  const base = { accountId: "5f0b6c1e-3c1a-4d9e-8f2b-1a2c3d4e5f60", occurredAt: "2026-12-19T10:00:00.000Z", transactionRef: "TX-1", receiptRef: null, note: null };
  it("accepts a top-up only with a positive amount, a currency and a transaction reference", () => {
    expect(topUpSchema.safeParse({ ...base, amount: 50, currency: "USD" }).success).toBe(true);
    expect(topUpSchema.safeParse({ ...base, amount: 0, currency: "USD" }).success).toBe(false);
    expect(topUpSchema.safeParse({ ...base, amount: 50, currency: "usd" }).success).toBe(false);
    expect(topUpSchema.safeParse({ ...base, amount: 50, currency: "USD", transactionRef: " " }).success).toBe(false);
  });
  it("requires a reason for a correction and refuses a correction of zero", () => {
    const value = { accountId: base.accountId, effectiveAt: base.occurredAt };
    expect(adjustmentSchema.safeParse({ ...value, amount: -5, reason: "Provider fee" }).success).toBe(true);
    expect(adjustmentSchema.safeParse({ ...value, amount: 0, reason: "Provider fee" }).success).toBe(false);
    expect(adjustmentSchema.safeParse({ ...value, amount: -5, reason: "x" }).success).toBe(false);
  });
});
