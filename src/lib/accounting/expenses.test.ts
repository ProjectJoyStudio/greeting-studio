// Order 35.2: the owner's expense rules that live in the browser-safe model.
import { describe, expect, it } from "vitest";
import {
  expenseCorrectable, providerLines, reconcile, summarizeExpenses, unpaidOf,
  type ExpenseRecord, type ExpenseRow, type ProviderAccount, type ProviderMonth, type ProviderUsage, type Reconciliation,
} from "./expenses";
import { NATURE_CLASS, hasAccounting, type AccountingRights } from "./model";

const usage = (over: Partial<ProviderUsage> = {}): ProviderUsage => ({
  summaries: null, summariesCount: 0, summariesOther: 0, reportedOps: null, estimatedOps: null, opsCount: 0, unknownOps: 0, otherOps: 0, ...over,
});
const account: ProviderAccount = { id: "acc", providerName: "P", serviceName: "S", currency: "USD", billingMethod: "prepaid", monitoring: true, balance: null };
const month = (m: string, over: Partial<ProviderUsage>): ProviderMonth => ({ ...usage(over), accountId: "acc", month: m, currency: "USD", computedAt: "2026-12-20T00:00:00Z" });
const row = (over: Partial<ExpenseRow>): ExpenseRow => ({
  nature: "document_confirmed_expense", sourceId: "shop", categoryId: "cat", departmentId: null, currency: "EUR", confirmed: true, amount: "0.00", count: 1, unknown: 0, ...over,
});

describe("provider expenses", () => {
  it("never adds a top-up and the use of the same funds as two expenses", () => {
    expect(NATURE_CLASS.provider_topup).toBe("money_out");
    expect(NATURE_CLASS.document_confirmed_expense).toBe("cost");
    const [line] = providerLines({
      accounts: [account], topups: [{ accountId: "acc", currency: "USD", amount: "50.00", count: 1 }],
      months: [month("2026-11-01", { summaries: "12.00" })], statements: [], firstMonth: "2026-11-01", lastMonth: "2026-11-01",
    });
    expect(line?.topups[0]?.amount).toBe("50.00");
    expect(line?.reported).toBe("12.00");
  });
  it("uses a confirmed statement instead of the provider's figures and estimates of its month", () => {
    const [line] = providerLines({
      accounts: [account], topups: [],
      months: [month("2026-10-01", { summaries: "10.00", estimatedOps: "3.00" }), month("2026-11-01", { summaries: "20.00", estimatedOps: "4.00" })],
      statements: [{ id: "s", accountId: "acc", month: "2026-10-01", amount: "11.50", currency: "USD", reference: "INV-1", documentDate: null, paid: "0" }],
      firstMonth: "2026-10-01", lastMonth: "2026-11-01",
    });
    expect(line?.confirmed).toEqual([{ currency: "USD", amount: "11.50" }]);
    expect(line?.reported).toBe("20.00");
    expect(line?.estimated).toBe("4.00");
  });
  it("names a month that is not consolidated instead of showing zero", () => {
    const [line] = providerLines({ accounts: [account], topups: [], months: [], statements: [], firstMonth: "2026-11-01", lastMonth: "2026-12-01" });
    expect(line?.missingMonths).toEqual(["2026-11-01", "2026-12-01"]);
    expect(line?.reported).toBeNull();
  });
});

describe("monthly reconciliation", () => {
  const base: Reconciliation = {
    timeZone: "UTC", month: "2026-11-01", monthFrom: "2026-11-01T00:00:00Z", monthTo: "2026-12-01T00:00:00Z",
    account, opening: { amount: "100.00", at: "2026-11-01T00:00:00Z", kind: "manual" }, closing: { amount: "118.00", at: "2026-12-01T00:00:00Z", kind: "manual" },
    topups: { amount: "50.00", count: 1, other: 0 }, adjustments: { amount: null, count: 0, other: 0 }, usage: usage({ summaries: "30.00" }),
    span: { until: "2026-12-01T00:00:00Z", topups: "50.00", adjustments: "0", usage: usage({ summaries: "30.00" }) },
    statement: null, history: [],
  };
  it("calculates the closing balance and the unexplained difference", () => {
    const view = reconcile(base);
    expect(view.calculated).toBe("120.00");
    expect(view.difference).toBe("-2.00");
    expect(view.status).toBe("open");
  });
  it("calculates nothing without an opening balance", () => {
    const view = reconcile({ ...base, opening: null, span: null });
    expect(view.calculated).toBeNull();
    expect(view.difference).toBeNull();
    expect(view.limits).toContain("no_opening");
  });
  it("shows the difference between the statement and the provider's figures apart", () => {
    const view = reconcile({ ...base, statement: {
      id: "s", amount: "31.25", currency: "USD", reference: "INV", documentDate: null, note: null, confirmedAt: "2026-12-02T00:00:00Z",
      confirmedBy: null, isCorrection: false, paid: "0",
    } });
    expect(view.statementDifference).toBe("1.25");
    expect(view.status).toBe("confirmed");
  });
});

describe("manual expenses", () => {
  it("keeps the cost and the money paid for it apart", () => {
    const [eur] = summarizeExpenses({
      rows: [row({ amount: "200.00" }), row({ nature: "monetary_payment", amount: "200.00" })],
      sources: [], outstanding: [],
    });
    expect(eur?.expenses.amount).toBe("200.00");
    expect(eur?.payments.amount).toBe("200.00");
  });
  it("leaves provider statements out of the category lines", () => {
    const [eur] = summarizeExpenses({
      rows: [row({ amount: "40.00" }), row({ sourceId: "prov", categoryId: null, amount: "99.00" })],
      sources: [{ id: "prov", sourceType: "provider", name: "P", active: true, providerAccountId: "acc", automatic: true }], outstanding: [],
    });
    expect(eur?.expenses.amount).toBe("40.00");
  });
  const record: ExpenseRecord = {
    id: "e", nature: "document_confirmed_expense", amount: "100.00", currency: "EUR", occurredAt: "2026-12-01T11:00:00Z", origin: "manual",
    sourceId: "shop", categoryId: "cat", sourceRef: null, note: null, reason: null, isVoid: false, correctsId: null, correctedBy: null,
    relatesTo: null, periodStart: null, documentDate: "2026-12-01", paid: "30.00", createdAt: "2026-12-01T11:00:00Z", createdBy: null, departmentId: null,
  };
  it("tells an unpaid invoice from a paid one", () => {
    expect(unpaidOf(record)).toBe("70.00");
    expect(unpaidOf({ ...record, paid: "100.00" })).toBeNull();
  });
  it("does not let an expense with payments be corrected before its payments", () => {
    expect(expenseCorrectable(record)).toBe(false);
    expect(expenseCorrectable({ ...record, paid: "0" })).toBe(true);
  });
});

describe("expense rights", () => {
  it("does not let viewing include details, entering, correcting or reconciling", () => {
    const viewer: AccountingRights = { superAdmin: false, permissions: ["view_expenses"] };
    for (const p of ["view_expense_details", "edit_records", "correct_records", "confirm_reconciliations"] as const) {
      expect(hasAccounting(viewer, p)).toBe(false);
    }
  });
});
