// Order 35.6: the rules of Financial Control, as the owner stated them.
import { describe, expect, it } from "vitest";
import { controlStatus, detect, percentOf, ruleVisible, type ControlInput, type ControlSettings, type RuleLine } from "./control";
import type { BalanceReview, ExpensesData, ProviderMonth } from "./expenses";
import type { FinancialsData, OverviewView } from "./overview";

const settings = (patch: Partial<ControlSettings> = {}): ControlSettings => ({
  enabled: true, rules: {}, intervalMinutes: null, startDate: "2026-01-01",
  statementYellowDays: null, statementRedDays: null, statementReminderDays: null,
  increaseYellowPercent: null, increaseRedPercent: null, increaseMinAmount: null,
  freshnessYellowHours: null, freshnessRedHours: null, reconcileYellowPercent: null, reconcileRedPercent: null,
  balanceYellowPercent: null, balanceRedPercent: null, balanceMinAmount: null, version: 1, ...patch,
});
const account = { id: "a1", providerName: "Provider", serviceName: "Service", currency: "EUR", billingMethod: "usage", monitoring: true, balance: null, statement: null };
const expenses = (patch: Partial<ExpensesData> = {}): ExpensesData => ({
  rights: { superAdmin: true, permissions: [] }, period: "custom", from: "2026-01-01", to: "2026-12-21", today: "2026-12-21", byDay: false,
  timeZone: "UTC", reportingCurrency: "EUR", ready: true, firstMonth: "2026-01-01", lastMonth: "2026-12-01", wholeMonths: false,
  rows: [], series: [], sources: [], categories: [], accounts: [account], topups: [], months: [], statements: [], outstanding: [], overdue: [],
  departments: [], department: null, days: [], providerTotals: [], providerTotalsMore: false, classes: [], ...patch,
});
const financials = (e: ExpensesData | null): FinancialsData => ({
  rights: { superAdmin: true, permissions: [] },
  scope: { income: false, expenses: e !== null, charity: false, credits: false, documents: false, exportReports: false },
  period: "custom", from: "2026-01-01", to: "2026-12-21", today: "2026-12-21", timeZone: "UTC", reportingCurrency: "EUR",
  fiscalYearStartMonth: null, tax: { country: null, taxNumber: null, vatNumber: null, vatStatus: null, note: null }, preparedAt: "2026-12-21T10:00:00Z",
  income: null, expenses: e, charity: null, credits: null, undocumented: null, previous: null,
});
const emptyView: OverviewView = { currencies: [], providers: [], consolidated: null, gaps: [] };
const input = (patch: Partial<ControlInput> = {}): ControlInput => ({
  settings: settings(), today: "2026-12-21", now: "2026-12-21T10:00:00Z", data: financials(expenses()), view: emptyView,
  lastMonth: null, monthBefore: null, ...patch,
});
const stateOf = (i: ControlInput, rule: string) => detect(i).results.find((r) => r.rule === rule)?.state;

describe("financial control: detection", () => {
  it("reports unpaid expenses without a recorded deadline as unpaid, never as overdue", () => {
    const out = detect(input({ data: financials(expenses({ outstanding: [{ currency: "EUR", amount: "120.00", count: 2 }] })) }));
    const found = out.findings.filter((f) => f.rule === "unpaid");
    expect(found).toHaveLength(1);
    expect(found[0]?.level).toBe("yellow");
    expect(JSON.stringify(found[0])).not.toMatch(/overdue/i);
    expect(out.results.find((r) => r.rule === "unpaid")?.detail["overdue"]).toBe(0);
  });

  it("never reports a rule without its threshold as checked", () => {
    const i = input();
    expect(stateOf(i, "statements")).toBe("not_configured");
    expect(stateOf(i, "reconciliation")).toBe("not_configured");
    expect(stateOf(i, "increase")).toBe("not_configured");
  });

  it("reports unreadable information as unknown, not as zero problems", () => {
    const out = detect(input({ data: null, view: null }));
    expect(out.findings).toHaveLength(0);
    for (const r of out.results) expect(r.state).toBe("unknown");
    // A part that could not be read inside readable data is unknown as well.
    expect(stateOf(input({ data: financials(null) }), "unpaid")).toBe("unknown");
    expect(stateOf(input(), "documents")).toBe("unknown");
  });

  it("names a switched-off rule as switched off and produces nothing for it", () => {
    const out = detect(input({
      settings: settings({ rules: { unpaid: false } }),
      data: financials(expenses({ outstanding: [{ currency: "EUR", amount: "5.00", count: 1 }] })),
    }));
    expect(out.results.find((r) => r.rule === "unpaid")?.state).toBe("disabled");
    expect(out.findings.filter((f) => f.rule === "unpaid")).toHaveLength(0);
  });

  it("warns about a statement difference only from the configured percentage on", () => {
    const month = { accountId: "a1", month: "2026-10-01", currency: "EUR", computedAt: "2026-11-02T00:00:00Z", daysAt: null,
      summaries: "100.00", summariesCount: 1, summariesOther: 0, reportedOps: null, estimatedOps: null, opsCount: 0, unknownOps: 0, otherOps: 0 };
    const statement = { id: "s1", accountId: "a1", month: "2026-10-01", amount: "104.00", currency: "EUR", reference: null, documentDate: null, paid: null, dueDate: null };
    const data = financials(expenses({ months: [month], statements: [statement] }));
    const at = (yellow: string, red: string | null) =>
      detect(input({ data, settings: settings({ reconcileYellowPercent: yellow, reconcileRedPercent: red }) })).findings.filter((f) => f.rule === "reconciliation");
    expect(at("5", null)).toHaveLength(0);
    expect(at("3", null)[0]?.level).toBe("yellow");
    expect(at("2", "3.5")[0]?.level).toBe("red");
    expect(at("3", null)[0]?.detail["difference"]).toBe("4.00");
  });

  it("does not compare a statement with provider figures that are unknown or in another currency", () => {
    const month = { accountId: "a1", month: "2026-10-01", currency: "EUR", computedAt: "2026-11-02T00:00:00Z", daysAt: null,
      summaries: null, summariesCount: 0, summariesOther: 0, reportedOps: null, estimatedOps: null, opsCount: 0, unknownOps: 0, otherOps: 0 };
    const statement = { id: "s1", accountId: "a1", month: "2026-10-01", amount: "104.00", currency: "EUR", reference: null, documentDate: null, paid: null, dueDate: null };
    const out = detect(input({ data: financials(expenses({ months: [month], statements: [statement] })), settings: settings({ reconcileYellowPercent: "1" }) }));
    expect(out.findings.filter((f) => f.rule === "reconciliation")).toHaveLength(0);
    expect(out.results.find((r) => r.rule === "reconciliation")?.detail["notComparable"]).toBe(1);
  });

  it("compares expenses only like with like and only above the configured threshold", () => {
    const row = (amount: string, currency = "EUR") => ({
      nature: "document_confirmed_expense", currency, confirmed: true, amount, count: 1, unknown: 0, sourceId: "s", categoryId: "c1", departmentId: null,
      reporting: null, converted: 0,
    });
    const month = (from: string, rows: unknown[]) => expenses({ from, rows: rows as ExpensesData["rows"], accounts: [], categories: [{ id: "c1", name: "Hosting", active: true }] });
    const run = (before: unknown[], now: unknown[], patch: Partial<ControlSettings>) => detect(input({
      settings: settings({ increaseYellowPercent: "50", ...patch }), lastMonth: month("2026-11-01", now), monthBefore: month("2026-10-01", before),
    })).findings.filter((f) => f.rule === "increase");
    expect(run([row("100.00")], [row("140.00")], {})).toHaveLength(0);
    expect(run([row("100.00")], [row("160.00")], {})[0]?.detail["percent"]).toBe("60.00");
    expect(run([row("100.00")], [row("160.00")], { increaseRedPercent: "60" })[0]?.level).toBe("red");
    // Another currency, no earlier figure and a too-small rise are not increases.
    expect(run([row("100.00", "USD")], [row("900.00")], {})).toHaveLength(0);
    expect(run([], [row("900.00")], {})).toHaveLength(0);
    expect(run([row("1.00")], [row("3.00")], { increaseMinAmount: "10" })).toHaveLength(0);
  });

  // ---- Order 35.7 ----
  it("calls an expense overdue only when a recorded deadline has passed and something is still unpaid", () => {
    const data = financials(expenses({
      outstanding: [{ currency: "EUR", amount: "120.00", count: 2 }],
      overdue: [{ currency: "EUR", amount: "70.00", count: 1, since: "2026-12-01" }],
    }));
    const found = detect(input({ data })).findings.filter((f) => f.rule === "unpaid");
    expect(found.map((f) => f.fingerprint)).toEqual(["unpaid:expenses:EUR", "overdue:expenses:EUR"]);
    expect(found[1]?.level).toBe("red");
    expect(found[1]?.detail["amount"]).toBe("70.00");
    // Paid in full: the next check no longer finds it, which is what resolves the warning.
    expect(detect(input({ data: financials(expenses()) })).findings.filter((f) => f.fingerprint.startsWith("overdue:"))).toHaveLength(0);
  });

  it("calls a statement overdue only past its recorded deadline and only while it is not fully paid", () => {
    const statement = { id: "s1", accountId: "a1", month: "2026-10-01", amount: "100.00", currency: "EUR", reference: null, documentDate: null, paid: "40.00", dueDate: null as string | null };
    const run = (patch: Partial<typeof statement>) =>
      detect(input({ data: financials(expenses({ statements: [{ ...statement, ...patch }] })) })).findings.filter((f) => f.fingerprint.startsWith("overdue:"));
    expect(run({})).toHaveLength(0);
    expect(run({ dueDate: "2026-12-21" })).toHaveLength(0);
    expect(run({ dueDate: "2026-12-31" })).toHaveLength(0);
    expect(run({ dueDate: "2026-12-20" })[0]?.detail["amount"]).toBe("60.00");
    expect(run({ dueDate: "2026-12-20", paid: "100.00" })).toHaveLength(0);
  });

  it("reports a missing statement only for an account that requires one", () => {
    const line = (statement: "required" | "not_applicable" | null) => ({
      account: { ...account, statement }, topups: [], confirmed: [], confirmedMonths: 0, reported: null, estimated: null, unknownOps: 0, otherCurrency: 0,
      missingMonths: [], unpaid: [], partial: [], missingDays: [], excluded: [],
      months: [{ month: "2026-10-01", from: "2026-10-01", to: "2026-10-31", whole: true, basis: "provider" as const, confirmed: null, reported: "5.00",
        estimated: null, unknownOps: 0, otherCurrency: 0, categoryId: null, departmentId: null }],
    });
    const run = (statement: "required" | "not_applicable" | null) =>
      detect(input({ settings: settings({ statementYellowDays: 10 }), view: { ...emptyView, providers: [line(statement)] } }));
    expect(run("required").findings.filter((f) => f.rule === "statements")).toHaveLength(1);
    expect(run("not_applicable").findings.filter((f) => f.rule === "statements")).toHaveLength(0);
    expect(run("not_applicable").results.find((r) => r.rule === "statements")?.detail["notApplicable"]).toBe(1);
    const open = run(null);
    expect(open.findings.filter((f) => f.rule === "statements")).toHaveLength(0);
    expect(open.results.find((r) => r.rule === "statements")?.detail["requirement"]).toBe("not_configured");
  });

  describe("provider balances", () => {
    const month = (patch: Partial<ProviderMonth> = {}): ProviderMonth => ({
      accountId: "a1", month: "2026-10-01", currency: "EUR", computedAt: "2026-11-02T00:00:00Z", daysAt: null,
      summaries: null, summariesCount: 0, summariesOther: 0, reportedOps: "30.00", estimatedOps: null, opsCount: 3, unknownOps: 0, otherOps: 0, ...patch,
    });
    const review = (patch: Partial<BalanceReview> = {}): BalanceReview => ({
      accountId: "a1", month: "2026-10-01",
      opening: { amount: "100.00", at: "2026-10-01T00:00:00Z", kind: "manual" }, closing: { amount: "110.00", at: "2026-11-01T00:00:00Z", kind: "manual" },
      openingGap: { before: false, edge: "2026-10-01T00:00:00Z", usage: month({ reportedOps: null, opsCount: 0 }), topups: "0", adjustments: "0", movements: 0, otherCurrency: 0 },
      closingGap: { before: false, edge: "2026-11-01T00:00:00Z", usage: month({ reportedOps: null, opsCount: 0 }), topups: "0", adjustments: "0", movements: 0, otherCurrency: 0 },
      topups: { amount: "50.00", count: 1, other: 0 }, adjustments: { amount: null, count: 0, other: 0 }, skipped: false, ...patch,
    });
    // 100 + 50 − 30 = 120 calculated, 110 recorded: 10.00 apart, 9.09 % of the recorded balance.
    const run = (months: ProviderMonth[], rows: BalanceReview[], patch: Partial<ControlSettings> = {}) => detect(input({
      settings: settings({ balanceYellowPercent: "5", ...patch }), data: financials(expenses({ months })), balances: { rows, skipped: 0 },
    }));
    const found = (out: ReturnType<typeof detect>) => out.findings.filter((f) => f.fingerprint.startsWith("balance:"));
    const detail = (out: ReturnType<typeof detect>) => out.results.find((r) => r.rule === "reconciliation")?.detail ?? {};

    it("warns about a confirmed difference from the configured percentage on", () => {
      const [f] = found(run([month()], [review()]));
      expect(f?.detail["difference"]).toBe("-10.00");
      expect(f?.detail["percent"]).toBe("9.09");
      expect(f?.detail["part"]).toBe("balance");
      expect(f?.level).toBe("yellow");
      expect(found(run([month()], [review()], { balanceRedPercent: "9" }))[0]?.level).toBe("red");
      expect(found(run([month()], [review()], { balanceYellowPercent: "10" }))).toHaveLength(0);
      expect(found(run([month()], [review()], { balanceMinAmount: "10.01" }))).toHaveLength(0);
      expect(found(run([month({ reportedOps: "40.00" })], [review()]))).toHaveLength(0);
    });
    it("never presents an estimate as a confirmed discrepancy", () => {
      const [f] = found(run([month({ reportedOps: null, estimatedOps: "30.00" })], [review()], { balanceRedPercent: "6" }));
      expect(f?.detail["part"]).toBe("balance_estimated");
      expect(f?.level).toBe("yellow");
    });
    it("compares nothing when a balance, the month's figures or their currency are missing, outdated or not comparable", () => {
      const cases: [ProviderMonth[], BalanceReview, string][] = [
        [[month()], review({ opening: null, openingGap: null }), "balancesNoReading"],
        [[month()], review({ closing: null, closingGap: null }), "balancesNoReading"],
        [[], review(), "balancesOutdated"],
        [[month({ computedAt: "2026-10-31T10:00:00Z" })], review(), "balancesOutdated"],
        [[month({ unknownOps: 2 })], review(), "balancesInsufficient"],
        [[month({ otherOps: 1 })], review(), "balancesInsufficient"],
        [[month()], review({ topups: { amount: "50.00", count: 1, other: 1 } }), "balancesInsufficient"],
        // A balance recorded a day away with a provider total in between cannot be carried to the edge.
        [[month()], review({ closing: { amount: "110.00", at: "2026-11-02T00:00:00Z", kind: "manual" },
          closingGap: { before: false, edge: "2026-11-01T00:00:00Z", usage: month({ reportedOps: null, summaries: "3.00", summariesCount: 1 }), topups: "0", adjustments: "0", movements: 0, otherCurrency: 0 } }), "balancesInsufficient"],
        [[month()], review({ skipped: true }), "balancesInsufficient"],
      ];
      for (const [months, r, key] of cases) {
        const out = run(months, [r]);
        expect(found(out)).toHaveLength(0);
        expect(detail(out)[key]).toBe(1);
        expect(detail(out)["balancesCompared"]).toBe(0);
      }
    });
    it("does not compare a month that a provider total reaches into from another month", () => {
      const total = { accountId: "a1", from: "2026-09-20T00:00:00Z", to: "2026-10-10T00:00:00Z", amount: "9.00", currency: "EUR", inside: true, firstMonth: "2026-09-01", lastMonth: "2026-10-01" };
      const out = detect(input({ settings: settings({ balanceYellowPercent: "5" }), balances: { rows: [review()], skipped: 0 },
        data: financials(expenses({ months: [month()], providerTotals: [total] })) }));
      expect(found(out)).toHaveLength(0);
      expect(detail(out)["balancesInsufficient"]).toBe(1);
    });
    it("leaves the rule unknown when the balances could not be read, and names an unset threshold", () => {
      expect(stateOf(input({ settings: settings({ balanceYellowPercent: "5" }), balances: null }), "reconciliation")).toBe("unknown");
      expect(detail(detect(input({ settings: settings({ reconcileYellowPercent: "5" }) })))["balances"]).toBe("not_configured");
      expect(detail(run([month()], [review()]))["statements"]).toBe("not_configured");
    });
  });

  it("works percentages out exactly", () => {
    expect(percentOf(4n, 100n)).toBe("4.00");
    expect(percentOf(-1n, 3n)).toBe("33.33");
    expect(percentOf(1n, 0n)).toBeNull();
  });
});

describe("financial control: status", () => {
  const line = (state: RuleLine["state"], detail: RuleLine["detail"] = {}): RuleLine => ({ rule: "unpaid", state, detail, checkedAt: null, completedAt: null });
  const base = { settings: settings({ intervalMinutes: 60 }), red: 0, yellow: 0, now: "2026-12-21T10:00:00Z",
    state: { running: false, lastAttemptAt: "2026-12-21T09:30:00Z", lastSuccessAt: "2026-12-21T09:30:00Z", lastErrorAt: null, lastTrigger: "manual" } };

  it("is green only after a completed check with every visible rule really checked", () => {
    expect(controlStatus({ ...base, rules: [line("ok")] }).level).toBe("green");
    expect(controlStatus({ ...base, rules: [line("ok"), line("disabled")] }).level).toBe("green");
  });
  it("is never green without a completed check, after a failed one, when checks are late or a rule is unknown", () => {
    expect(controlStatus({ ...base, rules: [line("ok")], state: { ...base.state, lastSuccessAt: null } }).level).toBe("unknown");
    expect(controlStatus({ ...base, rules: [line("ok")], state: { ...base.state, lastErrorAt: "2026-12-21T09:45:00Z" } }).reasons).toContain("last_failed");
    expect(controlStatus({ ...base, rules: [line("ok")], now: "2026-12-21T12:00:00Z" }).reasons).toContain("delayed");
    for (const state of ["unknown", "never", "not_configured"] as const) expect(controlStatus({ ...base, rules: [line(state)] }).level).toBe("unknown");
    expect(controlStatus({ ...base, rules: [line("ok", { freshness: "not_configured" })] }).level).toBe("unknown");
    // Order 35.7: an account nobody decided about is not a successful check.
    expect(controlStatus({ ...base, rules: [line("ok", { unconfigured: 1, requirement: "not_configured" })] }).reasons).toEqual(["accounts_unconfigured"]);
    expect(controlStatus({ ...base, rules: [line("ok", { unconfigured: 0, notApplicable: 2 })] }).level).toBe("green");
  });
  it("shows red before yellow, and says off when monitoring is off", () => {
    expect(controlStatus({ ...base, rules: [line("problems")], red: 1, yellow: 3 }).level).toBe("red");
    expect(controlStatus({ ...base, rules: [line("problems")], yellow: 3 }).level).toBe("yellow");
    expect(controlStatus({ ...base, rules: [line("ok")], settings: settings({ enabled: false }) }).level).toBe("off");
  });
});

describe("financial control: access", () => {
  it("shows a rule only to a person who may open one of its sections; the Super Admin sees all", () => {
    const charityOnly = { superAdmin: false, permissions: ["view_control", "view_charity"] as const };
    const rights = { superAdmin: false, permissions: [...charityOnly.permissions] };
    expect(ruleVisible(rights, "charity")).toBe(true);
    expect(ruleVisible(rights, "unpaid")).toBe(false);
    expect(ruleVisible(rights, "provider_warnings")).toBe(false);
    expect(ruleVisible({ superAdmin: true, permissions: [] }, "unpaid")).toBe(true);
  });
  it("names the permissions every finding needs", () => {
    const out = detect(input({ data: financials(expenses({ outstanding: [{ currency: "EUR", amount: "1.00", count: 1 }] })) }));
    for (const f of out.findings) expect(f.needs.length).toBeGreaterThan(0);
  });
});
