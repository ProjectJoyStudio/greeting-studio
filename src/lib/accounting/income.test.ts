// Order 35.1: the owner's income rules that live in the browser-safe model.
import { describe, expect, it } from "vitest";
import {
  addAmounts, breakdownOf, correctable, summarizeIncome,
  type IncomeConnection, type IncomeRecord, type IncomeRow, type IncomeSource,
} from "./income";
import { NATURE_CLASS, hasAccounting, type AccountingRights } from "./model";

const connection = (key: string, sourceId: string): IncomeConnection => ({
  key, sourceId, captureMode: "off", historyMode: "off", historyDoneAt: null, lastRecordedAt: null, lastError: null, lastErrorAt: null, waiting: 0,
});
const row = (over: Partial<IncomeRow>): IncomeRow => ({
  nature: "monetary_income", sourceId: null, categoryId: null, currency: "EUR", confirmed: true, amount: "0.00", count: 1, unknown: 0,
  tax: null, taxCount: 0, reporting: null, converted: 0, ...over,
});
const sources: IncomeSource[] = [
  { id: "credits", sourceType: "payment_system", name: "Credits", active: true },
  { id: "ads", sourceType: "advertising", name: "Ads", active: true },
  { id: "bank", sourceType: "other", name: "Bank", active: true },
];
const connections = [connection("credit_purchases", "credits")];

describe("exact money", () => {
  it("adds decimals without rounding errors", () => {
    expect(addAmounts("0.10", "0.20")).toBe("0.30");
    expect(addAmounts("19.99", "0.01")).toBe("20.00");
  });
  it("never turns an unknown amount into zero", () => {
    expect(addAmounts(null, null)).toBeNull();
    expect(addAmounts(null, "5.00")).toBe("5.00");
  });
});

describe("income summary", () => {
  it("never adds different currencies together", () => {
    const result = summarizeIncome({ rows: [row({ sourceId: "bank", amount: "10.00" }), row({ sourceId: "bank", currency: "USD", amount: "7.00" })], sources, connections });
    expect(result.map((s) => [s.currency, s.income.amount])).toEqual([["EUR", "10.00"], ["USD", "7.00"]]);
  });
  it("puts credit sales, advertising and other income on their own lines", () => {
    const [eur] = summarizeIncome({ rows: [
      row({ sourceId: "credits", amount: "20.00" }), row({ sourceId: "ads", amount: "5.00" }), row({ sourceId: "bank", amount: "3.00" }),
    ], sources, connections });
    expect(eur?.creditSales.amount).toBe("20.00");
    expect(eur?.customerPayments.amount).toBe("20.00");
    expect(eur?.advertising.amount).toBe("5.00");
    expect(eur?.other.amount).toBe("3.00");
    expect(eur?.income.amount).toBe("28.00");
  });
  it("takes refunds and fees off net receipts once", () => {
    const [eur] = summarizeIncome({ rows: [
      row({ sourceId: "bank", amount: "100.00" }), row({ nature: "customer_refund", sourceId: "bank", amount: "30.00", count: 2 }),
      row({ nature: "payment_fee", sourceId: "bank", amount: "2.50" }),
    ], sources, connections });
    expect(eur?.net).toEqual({ known: true, amount: "67.50" });
  });
  it("gives no net receipts while the fee of an automatically recorded payment is unknown", () => {
    const [eur] = summarizeIncome({ rows: [row({ sourceId: "credits", amount: "20.00" })], sources, connections });
    expect(eur?.net).toEqual({ known: false, reason: "fees_unknown" });
  });
  it("gives no net receipts while an amount is unknown", () => {
    const result = summarizeIncome({ rows: [row({ sourceId: "bank", amount: "10.00" }), row({ sourceId: "bank", currency: null, amount: null, unknown: 1 })], sources, connections });
    expect(result.find((s) => s.currency === "EUR")?.net).toEqual({ known: false, reason: "unknown_amounts" });
  });
  it("keeps unconfirmed amounts out of income", () => {
    const [eur] = summarizeIncome({ rows: [row({ sourceId: "bank", amount: "10.00" }), row({ sourceId: "bank", amount: "4.00", confirmed: false })], sources, connections });
    expect(eur?.income.amount).toBe("10.00");
    expect(eur?.unconfirmed.amount).toBe("4.00");
  });
  it("never counts a payment processor's payout as income", () => {
    const [eur] = summarizeIncome({ rows: [row({ nature: "payment_settlement", sourceId: "credits", amount: "500.00" })], sources, connections });
    expect(eur?.income.count).toBe(0);
    expect(NATURE_CLASS.payment_settlement).toBe("internal");
  });
  it("breaks income down by source without mixing in refunds", () => {
    const lines = breakdownOf({ rows: [row({ sourceId: "bank", amount: "10.00" }), row({ nature: "customer_refund", sourceId: "bank", amount: "4.00" })], series: [] }, "source");
    expect(lines).toEqual([{ key: "bank", currency: "EUR", money: { amount: "10.00", count: 1, unknown: 0 } }]);
  });
});

describe("income rights", () => {
  it("does not let viewing include details, creating or correcting", () => {
    const viewer: AccountingRights = { superAdmin: false, permissions: ["view_income"] };
    expect(hasAccounting(viewer, "view_income_details")).toBe(false);
    expect(hasAccounting(viewer, "edit_records")).toBe(false);
    expect(hasAccounting(viewer, "correct_records")).toBe(false);
  });
  it("lets only a manual income record still in force be corrected", () => {
    const record: IncomeRecord = {
      id: "a", nature: "monetary_income", amount: "10.00", currency: "EUR", taxAmount: null, occurredAt: "2026-12-01T11:00:00Z",
      origin: "manual", confirmation: "confirmed", sourceId: "bank", categoryId: null, sourceRef: null, note: null, reason: null,
      isVoid: false, correctsId: null, correctedBy: null, relatesTo: null, customerId: null, createdAt: "2026-12-01T11:00:00Z", createdBy: null,
    };
    expect(correctable(record)).toBe(true);
    expect(correctable({ ...record, origin: "imported" })).toBe(false);
    expect(correctable({ ...record, correctedBy: "b" })).toBe(false);
    expect(correctable({ ...record, isVoid: true })).toBe(false);
  });
});
