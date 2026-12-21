// Order 35.5: the owner's rules for the Financial Overview, the reports and currency conversions.
import { describe, expect, it } from "vitest";
import { confirmedEquivalent } from "./charity";
import type { ExpenseRow, ExpensesData, ProviderAccount } from "./expenses";
import type { IncomeData, IncomeRow } from "./income";
import { hasAccounting, permissionWorks, sectionState, type AccountingRights } from "./model";
import {
  REPORT_KINDS, buildOverview, completeness, consolidate, convertedAmount, creditLines, previousRange, reportOpen, type FinancialScope,
} from "./overview";
import { isPlainNumber, safeCell, toCsv } from "./report-export";

const rights: AccountingRights = { superAdmin: true, permissions: [] };
const scope: FinancialScope = { income: true, expenses: true, charity: true, credits: true, documents: true, exportReports: true };
const incomeRow = (over: Partial<IncomeRow>): IncomeRow => ({
  nature: "monetary_income", sourceId: null, categoryId: null, currency: "EUR", confirmed: true, amount: "0.00", count: 1, unknown: 0,
  tax: null, taxCount: 0, reporting: null, converted: 0, ...over,
});
const expenseRow = (over: Partial<ExpenseRow>): ExpenseRow => ({
  nature: "document_confirmed_expense", sourceId: "shop", categoryId: null, departmentId: null, currency: "EUR", confirmed: true, amount: "0.00",
  count: 1, unknown: 0, reporting: null, converted: 0, ...over,
});
const income = (rows: IncomeRow[]): IncomeData => ({
  rights, period: "month", from: "2026-11-01", to: "2026-11-30", today: "2026-12-20", byDay: true, timeZone: "UTC", reportingCurrency: "EUR",
  importsEnabled: true, ready: true, rows, series: [], sources: [], categories: [], connections: [],
});
const account: ProviderAccount = { id: "acc", providerName: "P", serviceName: "S", currency: "EUR", billingMethod: "prepaid", monitoring: true, balance: null, statement: null };
const expenses = (rows: ExpenseRow[], over: Partial<ExpensesData> = {}): ExpensesData => ({
  rights, period: "month", from: "2026-11-01", to: "2026-11-30", today: "2026-12-20", byDay: true, timeZone: "UTC", reportingCurrency: "EUR", ready: true,
  firstMonth: "2026-11-01", lastMonth: "2026-11-01", wholeMonths: true, rows, series: [], sources: [], categories: [], accounts: [], topups: [],
  months: [], statements: [], outstanding: [], overdue: [], departments: [], department: null, days: [], providerTotals: [], providerTotalsMore: false, classes: [], ...over,
});
const month = (summaries: string | null, estimatedOps: string | null) => ({
  accountId: "acc", month: "2026-11-01", currency: "EUR", computedAt: "2026-12-01T00:00:00Z", daysAt: "2026-12-01T00:00:00Z",
  summaries, summariesCount: 1, summariesOther: 0, reportedOps: null, estimatedOps, opsCount: 0, unknownOps: 0, otherOps: 0,
});

describe("financial result", () => {
  it("deducts a payment fee once, whichever side it was read from", () => {
    const view = buildOverview({
      scope, reportingCurrency: "EUR", charity: null,
      income: income([incomeRow({ amount: "100.00" }), incomeRow({ nature: "payment_fee", amount: "3.00" })]),
      expenses: expenses([expenseRow({ nature: "payment_fee", amount: "3.00" })]),
    });
    expect(view.currencies[0]?.fees.amount).toBe("3.00");
    expect(view.currencies[0]?.result.amount).toBe("97.00");
  });
  it("never deducts a top-up, a payment or an estimate: only the cost counts", () => {
    const view = buildOverview({
      scope, reportingCurrency: "EUR", charity: null, income: income([incomeRow({ amount: "100.00" })]),
      expenses: expenses([expenseRow({ amount: "20.00" }), expenseRow({ nature: "monetary_payment", amount: "20.00" })], {
        accounts: [account], topups: [{ accountId: "acc", currency: "EUR", amount: "50.00", count: 1 }], months: [month("10.00", "4.00")],
      }),
    });
    const eur = view.currencies[0];
    expect(eur?.topups).toBe("50.00");
    expect(eur?.providerEstimated).toBe("4.00");
    expect(eur?.result.amount).toBe("70.00");
    expect(eur?.result.state).toBe("partial");
    expect(eur?.result.gaps).toContain("estimates_apart");
  });
  it("shows no result to a person who may not see income or expenses", () => {
    const view = buildOverview({ scope: { ...scope, income: false }, reportingCurrency: "EUR", charity: null, income: null, expenses: expenses([expenseRow({ amount: "20.00" })]) });
    expect(view.currencies[0]?.result).toMatchObject({ state: "unavailable", amount: null });
    expect(view.gaps).toContain("no_income_access");
  });
});

describe("totals in the reporting currency", () => {
  it("adds another currency only through a documented conversion and counts what is left out", () => {
    const total = consolidate([
      { currency: "EUR", amount: "100.00", count: 2, unknown: 0, reporting: null, converted: 0 },
      { currency: "USD", amount: "300.00", count: 3, unknown: 0, reporting: "92.50", converted: 1 },
    ], "EUR");
    expect(total).toEqual({ amount: "192.50", missing: 2, unknown: 0, currencies: ["USD"] });
  });
  it("rounds the converted amount to two decimals the way the database does", () => {
    expect(convertedAmount("100.00", "0.925")).toBe("92.50");
    expect(convertedAmount("10.01", "1.0755")).toBe("10.77");
    expect(convertedAmount("3", "0.335")).toBe("1.01");
    expect(convertedAmount("abc", "1")).toBeNull();
  });
});

describe("periods", () => {
  it("takes the months just before whole months, and the same number of days before anything else", () => {
    expect(previousRange("2026-11-01", "2026-11-30")).toEqual({ from: "2026-10-01", to: "2026-10-31" });
    expect(previousRange("2026-10-01", "2026-12-31")).toEqual({ from: "2026-07-01", to: "2026-09-30" });
    expect(previousRange("2026-12-14", "2026-12-20")).toEqual({ from: "2026-12-07", to: "2026-12-13" });
    expect(previousRange("2026-12-20", "2026-12-20")).toEqual({ from: "2026-12-19", to: "2026-12-19" });
  });
});

describe("credits", () => {
  it("keeps the wallet's own split into purchased and bonus credits and invents no other", () => {
    const [used] = creditLines([
      { type: "order_charge", bucket: "bonus", direction: -1, credits: 30, count: 3 },
      { type: "order_charge", bucket: "purchased", direction: -1, credits: 70, count: 2 },
    ]);
    expect(used).toEqual({ group: "used", added: 0, taken: 100, purchasedBucket: -70, bonusBucket: -30, count: 5 });
  });
});

describe("charity", () => {
  it("never shows the full equivalent for partially confirmed credits", () => {
    expect(confirmedEquivalent({ collectedCredits: 1000, transferredCredits: 400, equivalent: "100.00" })).toEqual({ state: "unavailable" });
    expect(confirmedEquivalent({ collectedCredits: 1000, transferredCredits: 1000, equivalent: "100.00" })).toEqual({ state: "known", amount: "100.00" });
    expect(confirmedEquivalent({ collectedCredits: 1000, transferredCredits: 0, equivalent: "100.00" })).toEqual({ state: "none" });
  });
});

describe("rights", () => {
  it("opens the overview only with its own right, and never gives export with viewing", () => {
    const viewer: AccountingRights = { superAdmin: false, permissions: ["view_income", "view_expenses"] };
    expect(sectionState(viewer, "overview")).toBe("no_access");
    expect(hasAccounting(viewer, "export_reports")).toBe(false);
    expect(permissionWorks("view_overview") && permissionWorks("export_reports")).toBe(true);
    expect(sectionState({ superAdmin: true, permissions: [] }, "overview")).toBe("open");
  });
  it("offers a report only to a person who may see a part of it", () => {
    const only: FinancialScope = { income: true, expenses: false, charity: false, credits: false, documents: false, exportReports: false };
    expect(REPORT_KINDS.filter((k) => reportOpen(only, k))).toEqual(["overview", "income", "movements"]);
  });
});

describe("spreadsheet exports", () => {
  it("never lets a text from a person run as a formula", () => {
    expect(safeCell("=HYPERLINK(\"http://x\")")).toBe("'=HYPERLINK(\"http://x\")");
    expect(safeCell("+1+1")).toBe("'+1+1");
    expect(safeCell("  @SUM(A1)")).toBe("'  @SUM(A1)");
    expect(safeCell("Invoice 12")).toBe("Invoice 12");
  });
  it("keeps real amounts as numbers and guards everything else", () => {
    expect(isPlainNumber("-12.50")).toBe(true);
    expect(isPlainNumber("1234567890123456")).toBe(false);
    const csv = toCsv({ title: "Report", meta: [], notes: [], tables: [{ title: "T", columns: ["What", "Amount"], numeric: [false, true], rows: [["=cmd|' /C calc'!A0", "-12.50"]] }] });
    expect(csv).toContain("'=cmd|' /C calc'!A0,-12.50");
  });
});

// Order 35.7: the completeness indicators respect the statement requirement and the recorded deadlines.
describe("completeness indicators", () => {
  const count = (statement: ProviderAccount["statement"], over: Partial<ExpensesData> = {}) => {
    const e = expenses([], { accounts: [{ ...account, statement }], months: [month("10.00", null)], ...over });
    const data = { scope, reportingCurrency: "EUR", today: "2026-12-20", income: null, expenses: e, charity: null, credits: null, undocumented: null };
    const all = completeness(data, buildOverview({ scope, reportingCurrency: "EUR", charity: null, income: null, expenses: e }));
    return (key: string) => all.find((i) => i.key === key)?.count;
  };
  it("counts a missing statement only for an account that requires one, and names an undecided account apart", () => {
    expect(count("required")("reconciliations_missing")).toBe(1);
    expect(count("required")("provider_unconfirmed")).toBe(1);
    expect(count("not_applicable")("reconciliations_missing")).toBe(0);
    expect(count("not_applicable")("statements_unconfigured")).toBe(0);
    expect(count(null)("reconciliations_missing")).toBe(0);
    expect(count(null)("statements_unconfigured")).toBe(1);
  });
  it("counts as overdue only unpaid expenses past a recorded deadline", () => {
    expect(count(null, { outstanding: [{ currency: "EUR", amount: "9.00", count: 3 }] })("overdue")).toBe(0);
    const late = count(null, { outstanding: [{ currency: "EUR", amount: "9.00", count: 3 }], overdue: [{ currency: "EUR", amount: "4.00", count: 1, since: "2026-12-01" }] });
    expect(late("unpaid")).toBe(3);
    expect(late("overdue")).toBe(1);
  });
});
