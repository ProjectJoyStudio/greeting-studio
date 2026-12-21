// Order 35.2: the owner's expense rules that live in the browser-safe model.
import { describe, expect, it } from "vitest";
import {
  classOf, edgeBalance, expenseBreakdown, expenseCorrectable, providerLines, reconcile, summarizeExpenses, unpaidOf,
  type ExpenseRecord, type ExpenseRow, type ProviderAccount, type ProviderMonth, type ProviderUsage, type Reconciliation,
} from "./expenses";
import { NATURE_CLASS, hasAccounting, type AccountingRights } from "./model";

const usage = (over: Partial<ProviderUsage> = {}): ProviderUsage => ({
  summaries: null, summariesCount: 0, summariesOther: 0, reportedOps: null, estimatedOps: null, opsCount: 0, unknownOps: 0, otherOps: 0, ...over,
});
const account: ProviderAccount = { id: "acc", providerName: "P", serviceName: "S", currency: "USD", billingMethod: "prepaid", monitoring: true, balance: null, statement: null };
const month = (m: string, over: Partial<ProviderUsage>): ProviderMonth => ({ ...usage(over), accountId: "acc", month: m, currency: "USD", computedAt: "2026-12-20T00:00:00Z", daysAt: "2026-12-20T00:00:00Z" });
/** What every period carries besides the months: its dates, the days of cut months, provider totals and account classes. */
const whole = (from: string, to: string) => ({ from, to, days: [], providerTotals: [], classes: [] });
const row = (over: Partial<ExpenseRow>): ExpenseRow => ({
  nature: "document_confirmed_expense", sourceId: "shop", categoryId: "cat", departmentId: null, currency: "EUR", confirmed: true, amount: "0.00", count: 1, unknown: 0, reporting: null, converted: 0, ...over,
});

describe("provider expenses", () => {
  it("never adds a top-up and the use of the same funds as two expenses", () => {
    expect(NATURE_CLASS.provider_topup).toBe("money_out");
    expect(NATURE_CLASS.document_confirmed_expense).toBe("cost");
    const [line] = providerLines({
      accounts: [account], topups: [{ accountId: "acc", currency: "USD", amount: "50.00", count: 1 }],
      months: [month("2026-11-01", { summaries: "12.00" })], statements: [], firstMonth: "2026-11-01", lastMonth: "2026-11-01",
      ...whole("2026-11-01", "2026-11-30"),
    });
    expect(line?.topups[0]?.amount).toBe("50.00");
    expect(line?.reported).toBe("12.00");
  });
  it("uses a confirmed statement instead of the provider's figures and estimates of its month", () => {
    const [line] = providerLines({
      accounts: [account], topups: [],
      months: [month("2026-10-01", { summaries: "10.00", estimatedOps: "3.00" }), month("2026-11-01", { summaries: "20.00", estimatedOps: "4.00" })],
      statements: [{ id: "s", accountId: "acc", month: "2026-10-01", amount: "11.50", currency: "USD", reference: "INV-1", documentDate: null, paid: "0", dueDate: null }],
      firstMonth: "2026-10-01", lastMonth: "2026-11-01", ...whole("2026-10-01", "2026-11-30"),
    });
    expect(line?.confirmed).toEqual([{ currency: "USD", amount: "11.50" }]);
    expect(line?.reported).toBe("20.00");
    expect(line?.estimated).toBe("4.00");
  });
  it("names a month that is not consolidated instead of showing zero", () => {
    const [line] = providerLines({ accounts: [account], topups: [], months: [], statements: [], firstMonth: "2026-11-01", lastMonth: "2026-12-01", ...whole("2026-11-01", "2026-12-31") });
    expect(line?.missingMonths).toEqual(["2026-11-01", "2026-12-01"]);
    expect(line?.reported).toBeNull();
  });
});

// Order 35.5: a whole month's amount is never the expense of a day or of a shorter period.
describe("provider figures of a period shorter than a month", () => {
  const day = (d: string, reportedOps: string) => ({ accountId: "acc", day: d, currency: "USD", reportedOps, estimatedOps: null, opsCount: 1, unknownOps: 0, otherOps: 0 });
  const cut = { accounts: [account], topups: [], firstMonth: "2026-11-01", lastMonth: "2026-11-01", from: "2026-11-10", to: "2026-11-10", classes: [] };
  it("counts only the operations of the chosen day, never the month's figure", () => {
    const [line] = providerLines({
      ...cut, months: [month("2026-11-01", { reportedOps: "300.00" })], statements: [], providerTotals: [],
      days: [day("2026-11-09", "9.00"), day("2026-11-10", "4.50"), day("2026-11-11", "7.00")],
    });
    expect(line?.reported).toBe("4.50");
    expect(line?.partial).toEqual([{ month: "2026-11-01", from: "2026-11-10", to: "2026-11-10" }]);
  });
  it("leaves a monthly statement out and lists it with the month it covers", () => {
    const [line] = providerLines({
      ...cut, months: [month("2026-11-01", {})], days: [day("2026-11-10", "4.50")], providerTotals: [],
      statements: [{ id: "s", accountId: "acc", month: "2026-11-01", amount: "310.00", currency: "USD", reference: "INV", documentDate: null, paid: "0", dueDate: null }],
    });
    expect(line?.confirmed).toEqual([]);
    expect(line?.reported).toBe("4.50");
    expect(line?.excluded).toEqual([{ kind: "statement", from: "2026-11-01", to: "2026-11-30", amount: "310.00", currency: "USD" }]);
  });
  it("leaves out a provider total that covers more than the period, and counts one that lies inside it", () => {
    const total = (from: string, to: string, amount: string, inside: boolean) =>
      ({ accountId: "acc", from, to, amount, currency: "USD", inside, firstMonth: "2026-11-01", lastMonth: "2026-11-01" });
    const [line] = providerLines({
      ...cut, months: [month("2026-11-01", {})], days: [], statements: [],
      providerTotals: [total("2026-11-01T00:00:00Z", "2026-12-01T00:00:00Z", "300.00", false), total("2026-11-10T00:00:00Z", "2026-11-11T00:00:00Z", "8.00", true)],
    });
    expect(line?.reported).toBe("8.00");
    expect(line?.excluded).toHaveLength(1);
    expect(line?.excluded[0]?.amount).toBe("300.00");
  });
  it("names days that are not worked out instead of showing zero", () => {
    const [line] = providerLines({ ...cut, months: [{ ...month("2026-11-01", { reportedOps: "300.00" }), daysAt: null }], days: [], statements: [], providerTotals: [] });
    expect(line?.reported).toBeNull();
    expect(line?.missingDays).toEqual([{ month: "2026-11-01", from: "2026-11-10", to: "2026-11-10" }]);
  });
});

// Order 35.5: a class applies from its month on; earlier months keep the class they had.
describe("provider account classes", () => {
  const classes = [
    { accountId: "acc", categoryId: "ai", departmentId: null, from: "2026-01-01", createdAt: "2026-01-05T00:00:00Z" },
    { accountId: "acc", categoryId: "hosting", departmentId: "dev", from: "2026-11-01", createdAt: "2026-11-02T00:00:00Z" },
  ];
  it("does not reassign earlier months when the class changes", () => {
    expect(classOf(classes, "acc", "2026-10-01")?.categoryId).toBe("ai");
    expect(classOf(classes, "acc", "2026-11-01")?.categoryId).toBe("hosting");
    expect(classOf(classes, "acc", "2025-12-01")).toBeNull();
  });
  it("shows provider consumption under its category as a breakdown, with unassigned kept visible", () => {
    const lines = expenseBreakdown({
      rows: [row({ amount: "40.00" })], series: [], sources: [], department: null, accounts: [account], topups: [],
      months: [month("2026-10-01", { summaries: "10.00" }), month("2026-11-01", { summaries: "20.00" })], statements: [],
      firstMonth: "2026-10-01", lastMonth: "2026-11-01", from: "2026-10-01", to: "2026-11-30", days: [], providerTotals: [],
      classes: classes.slice(1),
    }, "category");
    expect(lines.find((l) => l.key === "" && l.basis === "provider_reported")?.money.amount).toBe("10.00");
    expect(lines.find((l) => l.key === "hosting" && l.basis === "provider_reported")?.money.amount).toBe("20.00");
    expect(lines.find((l) => l.key === "cat" && l.basis === "recorded")?.money.amount).toBe("40.00");
  });
});

// Order 35.5: a nearby balance is not an exact one.
describe("balances at the edge of a month", () => {
  const gap = (over: Partial<ProviderUsage>, extra: { topups?: string; before?: boolean } = {}) => ({
    before: extra.before ?? true, edge: "2026-11-01T00:00:00Z", usage: usage(over), topups: extra.topups ?? "0", adjustments: "0", movements: 0, otherCurrency: 0,
  });
  const reading = (at: string) => ({ amount: "100.00", at, kind: "manual" });
  it("calls a balance exact only when it was recorded at the edge", () => {
    expect(edgeBalance(reading("2026-11-01T00:00:00Z"), gap({}))?.kind).toBe("exact");
    expect(edgeBalance(reading("2026-10-30T10:00:00Z"), gap({}))?.kind).toBe("calculated");
  });
  it("carries a nearby balance to the edge through the recorded movements", () => {
    const e = edgeBalance(reading("2026-10-30T10:00:00Z"), gap({ reportedOps: "12.00" }, { topups: "50.00" }));
    expect(e).toMatchObject({ kind: "calculated", amount: "138.00", recorded: "100.00" });
    expect(edgeBalance(reading("2026-11-02T10:00:00Z"), gap({ reportedOps: "12.00" }, { before: false }))?.amount).toBe("112.00");
  });
  it("says estimated when estimates were needed, and gives no figure when a cost is unknown", () => {
    expect(edgeBalance(reading("2026-10-30T10:00:00Z"), gap({ estimatedOps: "3.00" }))?.kind).toBe("estimated");
    expect(edgeBalance(reading("2026-10-30T10:00:00Z"), gap({ unknownOps: 2 }))).toMatchObject({ kind: "nearby", amount: null });
  });
});

describe("monthly reconciliation", () => {
  const base: Reconciliation = {
    timeZone: "UTC", month: "2026-11-01", monthFrom: "2026-11-01T00:00:00Z", monthTo: "2026-12-01T00:00:00Z",
    account, opening: { amount: "100.00", at: "2026-11-01T00:00:00Z", kind: "manual" }, closing: { amount: "118.00", at: "2026-12-01T00:00:00Z", kind: "manual" },
    topups: { amount: "50.00", count: 1, other: 0 }, adjustments: { amount: null, count: 0, other: 0 }, usage: usage({ summaries: "30.00" }),
    span: { until: "2026-12-01T00:00:00Z", topups: "50.00", adjustments: "0", usage: usage({ summaries: "30.00" }) },
    statement: null, history: [], openingGap: null, closingGap: null,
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
      confirmedBy: null, isCorrection: false, paid: "0", dueDate: null,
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
    relatesTo: null, periodStart: null, documentDate: "2026-12-01", paid: "30.00", createdAt: "2026-12-01T11:00:00Z", createdBy: null, departmentId: null, dueDate: null,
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
