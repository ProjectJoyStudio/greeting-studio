// Order 35.3: the owner's charity accounting and department rules that live in the browser-safe model.
import { describe, expect, it } from "vitest";
import {
  allocationsFit, charityDifference, collectionView, transferAffected, transferCorrectable,
  type CollectionRow, type TransferRecord,
} from "./charity";
import { expenseBreakdown, summarizeExpenses, type ExpenseRow } from "./expenses";
import { NATURE_CLASS, hasAccounting, type AccountingRights } from "./model";

const collection = (over: Partial<CollectionRow> = {}): CollectionRow => ({
  id: "c1", number: 1, status: "transferred", collectedCredits: 1000, equivalent: "100.00", transferredCredits: 1000, closedAt: null,
  confirmations: [{ id: "k1", credits: 1000, confirmedAt: "2026-12-01T00:00:00Z", reportId: "r1", reportPublished: true, foundation: "F", correctedAt: null, linked: 1 }],
  money: [{ currency: "EUR", amount: "100.00", count: 1 }], ...over,
});
const transfer = (over: Partial<TransferRecord> = {}): TransferRecord => ({
  id: "t1", amount: "100.00", currency: "EUR", occurredAt: "2026-12-02T11:00:00Z", sourceId: "f", sourceRef: "BANK-1", note: null, reason: null,
  isVoid: false, correctsId: null, correctedBy: null, createdAt: "2026-12-02T11:00:00Z", createdBy: null,
  details: { country: null, purpose: "Aid", documentRef: null, allocations: [{ collectionId: "c1", number: 1, amount: "100.00" }],
    confirmations: [{ id: "k1", collectionId: "c1", number: 1, credits: 1000, confirmedAt: "2026-12-01T00:00:00Z", reportId: "r1", correctedAt: null }] },
  ...over,
});

describe("charity credits and money", () => {
  it("keeps donated credits out of income and counts a bank transfer as money that left, once", () => {
    expect(NATURE_CLASS.charity_credit_equivalent).toBe("internal");
    expect(NATURE_CLASS.charity_bank_transfer).toBe("money_out");
  });
  it("compares completed collections with actual EUR transfers and never converts other currencies", () => {
    const d = charityDifference({ completedEquivalent: "250.00" }, [
      { currency: "EUR", amount: "100.00", count: 1, unknown: 0, reporting: null, converted: 0 },
      { currency: "USD", amount: "60.00", count: 1, unknown: 0, reporting: null, converted: 0 },
    ]);
    expect(d.difference).toBe("150.00");
    expect(d.otherCurrencies.map((t) => t.currency)).toEqual(["USD"]);
  });
  it("shows the whole equivalent as not transferred when no bank transfer is recorded", () => {
    const d = charityDifference({ completedEquivalent: "250.00" }, []);
    expect(d.transferred).toBeNull();
    expect(d.difference).toBe("250.00");
  });
  it("does not treat an internal confirmation as proof of a bank payment", () => {
    const v = collectionView(collection({ money: [] }));
    expect(v.issues).toContain("confirmed_without_transfer");
    expect(v.settled).toBe(false);
    expect(v.remaining).toBe("100.00");
  });
  it("supports partial transfers: what is not yet transferred stays visible", () => {
    const v = collectionView(collection({ status: "partially_transferred", transferredCredits: 400, money: [{ currency: "EUR", amount: "40.00", count: 1 }] }));
    expect(v.remaining).toBe("60.00");
    expect(v.settled).toBe(false);
  });
  it("names a bank transfer whose confirmation was corrected, without changing it", () => {
    const corrected = collection({ transferredCredits: 0, status: "awaiting_transfer",
      confirmations: [{ id: "k1", credits: 1000, confirmedAt: "2026-12-01T00:00:00Z", reportId: "r1", reportPublished: true, foundation: "F", correctedAt: "2026-12-05T00:00:00Z", linked: 1 }] });
    const v = collectionView(corrected);
    expect(v.issues).toContain("corrected_link");
    expect(v.confirmedCredits).toBe(0);
    expect(v.correctedCredits).toBe(1000);
    expect(v.transferred).toBe("100.00");
    const t = transfer();
    t.details?.confirmations.forEach((k) => { k.correctedAt = "2026-12-05T00:00:00Z"; });
    expect(transferAffected(t)).toBe(true);
    expect(transferCorrectable(t)).toBe(true);
  });
  it("never lets the parts of one transfer exceed the transfer or name a collection twice", () => {
    expect(allocationsFit("100.00", [{ collectionId: "a", amount: "60.00" }, { collectionId: "b", amount: "40.00" }])).toBe(true);
    expect(allocationsFit("100.00", [{ collectionId: "a", amount: "60.00" }, { collectionId: "b", amount: "40.01" }])).toBe(false);
    expect(allocationsFit("100.00", [{ collectionId: "a", amount: "50.00" }, { collectionId: "a", amount: "50.00" }])).toBe(false);
    expect(allocationsFit("100.00", [])).toBe(true);
  });
  it("corrects only a record in force", () => {
    expect(transferCorrectable(transfer({ correctedBy: "t2" }))).toBe(false);
    expect(transferCorrectable(transfer({ isVoid: true, correctsId: "t0", details: null }))).toBe(false);
  });
});

describe("departments", () => {
  const row = (over: Partial<ExpenseRow>): ExpenseRow => ({
    nature: "document_confirmed_expense", sourceId: "shop", categoryId: "cat", departmentId: null, currency: "EUR", confirmed: true,
    amount: "0.00", count: 1, unknown: 0, reporting: null, converted: 0, ...over,
  });
  // No provider accounts here: the breakdown holds recorded expenses only.
  const none = {
    series: [], sources: [], department: null, accounts: [], topups: [], months: [], statements: [], firstMonth: "2026-11-01", lastMonth: "2026-11-01",
    from: "2026-11-01", to: "2026-11-30", days: [], providerTotals: [], classes: [],
  };
  const rows = [row({ departmentId: "ads", amount: "30.00" }), row({ departmentId: "dev", amount: "50.00" }), row({ amount: "20.00" })];
  it("are a breakdown of the same expense records, never extra expenses", () => {
    const [summary] = summarizeExpenses({ rows, sources: [], outstanding: [] });
    expect(summary?.expenses.amount).toBe("100.00");
    const lines = expenseBreakdown({ rows, ...none }, "department");
    expect(lines.map((l) => [l.key, l.money.amount])).toEqual([["", "20.00"], ["ads", "30.00"], ["dev", "50.00"]]);
  });
  it("keep an expense without a department valid, as unassigned", () => {
    const lines = expenseBreakdown({ rows: [row({ amount: "20.00" })], ...none }, "department");
    expect(lines[0]?.key).toBe("");
  });
});

describe("charity rights", () => {
  it("does not let viewing include details, entering or correcting", () => {
    const viewer: AccountingRights = { superAdmin: false, permissions: ["view_charity"] };
    for (const p of ["view_charity_details", "edit_records", "correct_records", "manage_settings"] as const) {
      expect(hasAccounting(viewer, p)).toBe(false);
    }
  });
  it("gives the Super Admin Charity Accounting without any grant", () => {
    const owner: AccountingRights = { superAdmin: true, permissions: [] };
    for (const p of ["view_charity", "view_charity_details", "edit_records", "correct_records"] as const) expect(hasAccounting(owner, p)).toBe(true);
  });
});
