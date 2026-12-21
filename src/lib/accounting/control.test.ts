// Order 35.6: the rules of Financial Control, as the owner stated them.
import { describe, expect, it } from "vitest";
import { controlStatus, detect, percentOf, ruleVisible, type ControlInput, type ControlSettings, type RuleLine } from "./control";
import type { ExpensesData } from "./expenses";
import type { FinancialsData, OverviewView } from "./overview";

const settings = (patch: Partial<ControlSettings> = {}): ControlSettings => ({
  enabled: true, rules: {}, intervalMinutes: null, startDate: "2026-01-01",
  statementYellowDays: null, statementRedDays: null, statementReminderDays: null,
  increaseYellowPercent: null, increaseRedPercent: null, increaseMinAmount: null,
  freshnessYellowHours: null, freshnessRedHours: null, reconcileYellowPercent: null, reconcileRedPercent: null, version: 1, ...patch,
});
const account = { id: "a1", providerName: "Provider", serviceName: "Service", currency: "EUR", billingMethod: "usage", monitoring: true, balance: null };
const expenses = (patch: Partial<ExpensesData> = {}): ExpensesData => ({
  rights: { superAdmin: true, permissions: [] }, period: "custom", from: "2026-01-01", to: "2026-12-21", today: "2026-12-21", byDay: false,
  timeZone: "UTC", reportingCurrency: "EUR", ready: true, firstMonth: "2026-01-01", lastMonth: "2026-12-01", wholeMonths: false,
  rows: [], series: [], sources: [], categories: [], accounts: [account], topups: [], months: [], statements: [], outstanding: [],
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
  it("reports unpaid expenses as unpaid, never as overdue, because no payment deadline is recorded", () => {
    const out = detect(input({ data: financials(expenses({ outstanding: [{ currency: "EUR", amount: "120.00", count: 2 }] })) }));
    const found = out.findings.filter((f) => f.rule === "unpaid");
    expect(found).toHaveLength(1);
    expect(found[0]?.level).toBe("yellow");
    expect(JSON.stringify(found[0])).not.toMatch(/overdue/i);
    expect(out.results.find((r) => r.rule === "unpaid")?.detail["deadlines"]).toBe("not_recorded");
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
    const statement = { id: "s1", accountId: "a1", month: "2026-10-01", amount: "104.00", currency: "EUR", reference: null, documentDate: null, paid: null };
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
    const statement = { id: "s1", accountId: "a1", month: "2026-10-01", amount: "104.00", currency: "EUR", reference: null, documentDate: null, paid: null };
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
