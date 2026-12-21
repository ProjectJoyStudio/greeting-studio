// Project Joy Accounting, Financial Control (Order 35.6): the browser-safe model. The checks have no
// calculation of their own: they look at the very answers the Financial Overview, Expenses, Income and
// Charity pages show (`FinancialsData`, `buildOverview`, `expenseBreakdown`, `statementGap`) and name what
// needs attention. The rules kept here: a rule that could not be checked is unknown, never "no problems";
// an expense is overdue only when a recorded payment deadline has passed and something is still unpaid; a
// missing statement is reported only for accounts that require one; an estimated balance difference is
// never a confirmed discrepancy; no threshold lives in code — a rule without its setting is "not configured"; and a warning says which permissions a person
// needs to see it, so nothing is shown that the person could not open in its own section.
import { z } from "zod";
import { charityDifference } from "./charity";
import { balanceCheck, expenseBreakdown, monthEnd, overdueStatements, statementGap, type BalanceReview, type ExpensesData } from "./expenses";
import { DATE_TEXT, connectionState, toUnits } from "./income";
import { hasAccounting, type AccountingPermission, type AccountingRights } from "./model";
import type { FinancialsData, OverviewView } from "./overview";

// ---- Rules ----
export const CONTROL_RULES = [
  "unpaid", "statements", "documents", "provider_warnings", "reconciliation", "charity", "conversions", "increase", "totals", "processing",
] as const;
export type ControlRule = (typeof CONTROL_RULES)[number];
export const isControlRule = (value: unknown): value is ControlRule =>
  typeof value === "string" && (CONTROL_RULES as readonly string[]).includes(value);
/** A person sees the line of a rule with any of these permissions; a single warning names its own, all of which are needed. */
export const RULE_SCOPE: Record<ControlRule, AccountingPermission[]> = {
  unpaid: ["view_expenses"], statements: ["view_expenses"], documents: ["view_documents"], provider_warnings: ["view_expenses"],
  reconciliation: ["view_expenses"], charity: ["view_charity"], conversions: ["view_income", "view_expenses", "view_charity"],
  increase: ["view_expenses"], totals: ["view_income", "view_expenses", "view_charity", "view_overview"], processing: ["view_income"],
};
export const ruleVisible = (rights: AccountingRights, rule: ControlRule): boolean => RULE_SCOPE[rule].some((p) => hasAccounting(rights, p));

export type WarningLevel = "yellow" | "red";
export type RuleState = "ok" | "problems" | "unknown" | "not_configured" | "disabled";
/** Plain values only: they travel to the database and back to the page. */
export type Detail = Record<string, string | number | null>;
export interface RuleResult { rule: ControlRule; state: RuleState; detail: Detail }
export interface Finding {
  fingerprint: string; rule: ControlRule; level: WarningLevel; needs: AccountingPermission[]; detail: Detail;
  /** Days after which an open warning is brought up again; absent = never. */
  remindDays?: number;
}

// ---- Settings ----
export interface ControlSettings {
  enabled: boolean; rules: Partial<Record<ControlRule, boolean>>; intervalMinutes: number | null; startDate: string | null;
  statementYellowDays: number | null; statementRedDays: number | null; statementReminderDays: number | null;
  increaseYellowPercent: string | null; increaseRedPercent: string | null; increaseMinAmount: string | null;
  freshnessYellowHours: number | null; freshnessRedHours: number | null;
  reconcileYellowPercent: string | null; reconcileRedPercent: string | null;
  /** Calculated against confirmed provider balance: % of the confirmed balance, and the smallest difference worth a warning. */
  balanceYellowPercent: string | null; balanceRedPercent: string | null; balanceMinAmount: string | null;
  version: number;
}
export const ruleOn = (s: Pick<ControlSettings, "rules">, rule: ControlRule): boolean => s.rules[rule] !== false;

const wholeOrNull = (min: number, max: number) => z.number().int().min(min).max(max).nullable();
const percentText = z.string().regex(/^\d{1,6}(\.\d{1,2})?$/).nullable();
export const controlSettingsSchema = z.object({
  enabled: z.boolean(),
  rules: z.record(z.enum(CONTROL_RULES), z.boolean()),
  intervalMinutes: wholeOrNull(15, 10080),
  startDate: z.string().regex(DATE_TEXT).nullable(),
  statementYellowDays: wholeOrNull(0, 366), statementRedDays: wholeOrNull(0, 366), statementReminderDays: wholeOrNull(1, 366),
  increaseYellowPercent: percentText, increaseRedPercent: percentText,
  increaseMinAmount: z.string().regex(/^\d{1,12}(\.\d{1,2})?$/).nullable(),
  freshnessYellowHours: wholeOrNull(1, 8760), freshnessRedHours: wholeOrNull(1, 8760),
  reconcileYellowPercent: percentText, reconcileRedPercent: percentText,
  balanceYellowPercent: percentText, balanceRedPercent: percentText, balanceMinAmount: z.string().regex(/^\d{1,12}(\.\d{1,2})?$/).nullable(),
  version: z.number().int().min(1),
});
export type ControlSettingsInput = z.infer<typeof controlSettingsSchema>;

// ---- Small exact helpers ----
const abs = (n: bigint): bigint => (n < 0n ? -n : n);
/** change / base as a percentage with two decimals, exact; null when the base is not above zero. */
export function percentOf(change: bigint, base: bigint): string | null {
  if (base <= 0n) return null;
  const hundredths = (abs(change) * 10_000n) / base;
  return `${hundredths / 100n}.${(hundredths % 100n).toString().padStart(2, "0")}`;
}
const reaches = (value: string | null, threshold: string | null): boolean => {
  const v = toUnits(value);
  const t = toUnits(threshold);
  return v !== null && t !== null && v >= t;
};
const daysFrom = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const hoursFrom = (from: string, to: string): number | null => {
  const ms = Date.parse(to) - Date.parse(from);
  return Number.isFinite(ms) ? ms / 3_600_000 : null;
};
const firstOfMonth = (day: string): string => `${day.slice(0, 7)}-01`;
/** The first day of the month `offset` months away from the month of `day`. */
export function shiftMonth(day: string, offset: number): string {
  return new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1 + offset, 1)).toISOString().slice(0, 10);
}
const accountName = (a: { providerName: string; serviceName: string }): string => [a.providerName, a.serviceName].filter((x) => x.length > 0).join(" · ");

// ---- Detection ----
export interface ControlInput {
  settings: ControlSettings;
  /** Today in the accounting time zone, and the moment of the check. */
  today: string; now: string;
  /** Everything from the monitoring start date to today, read with the owner's unrestricted view; null = could not be read. */
  data: FinancialsData | null; view: OverviewView | null;
  /** The last completed month and the month before it, for the comparison of expenses; null = could not be read. */
  lastMonth: ExpensesData | null; monthBefore: ExpensesData | null;
  /** The recorded balances at the edges of the completed months; null = could not be read, undefined = not asked for. */
  balances?: { rows: BalanceReview[]; skipped: number } | null;
}
export interface ControlOutcome { results: RuleResult[]; findings: Finding[] }

type Check = (i: ControlInput & { data: FinancialsData; view: OverviewView }, out: Finding[]) => { state?: RuleState; detail?: Detail } | void;

const unpaid: Check = ({ data, view }, out) => {
  const e = data.expenses;
  if (!e) return { state: "unknown" };
  for (const o of e.outstanding) {
    if (o.count > 0) out.push({ fingerprint: `unpaid:expenses:${o.currency}`, rule: "unpaid", level: "yellow", needs: ["view_expenses"],
      detail: { part: "expenses", currency: o.currency, count: o.count, amount: o.amount } });
  }
  for (const line of view.providers) {
    for (const u of line.unpaid) out.push({ fingerprint: `unpaid:statement:${line.account.id}:${u.currency}`, rule: "unpaid", level: "yellow",
      needs: ["view_expenses"], detail: { part: "statement", account: accountName(line.account), accountId: line.account.id, currency: u.currency, amount: u.amount } });
  }
  // Overdue: only where a payment deadline is recorded, has passed, and something is still unpaid. The
  // warning leaves by itself once the check finds nothing outstanding past its deadline.
  let overdue = 0;
  for (const o of e.overdue) {
    if (o.count <= 0) continue;
    overdue += o.count;
    out.push({ fingerprint: `overdue:expenses:${o.currency}`, rule: "unpaid", level: "red", needs: ["view_expenses"],
      detail: { part: "overdue_expenses", currency: o.currency, count: o.count, amount: o.amount, since: o.since } });
  }
  for (const s of overdueStatements(e)) {
    const account = e.accounts.find((a) => a.id === s.accountId);
    overdue += 1;
    out.push({ fingerprint: `overdue:statement:${s.accountId}:${s.month}`, rule: "unpaid", level: "red", needs: ["view_expenses"],
      detail: { part: "overdue_statement", account: account ? accountName(account) : null, accountId: s.accountId, month: s.month, currency: s.currency, amount: s.amount, since: s.dueDate } });
  }
  return { detail: { overdue } };
};

const statements: Check = ({ data, view, settings, today }, out) => {
  if (settings.statementYellowDays === null) return { state: "not_configured" };
  if (!data.expenses) return { state: "unknown" };
  let unconfigured = 0;
  let notApplicable = 0;
  for (const line of view.providers) {
    // Only an account that requires a statement can miss one. An account nobody decided about is counted
    // and named: it is neither a problem nor checked.
    if (line.account.statement === null) { unconfigured += 1; continue; }
    if (line.account.statement === "not_applicable") { notApplicable += 1; continue; }
    for (const m of line.months) {
      // The same definition the completeness indicator uses: a whole month that has ended and has no confirmed statement.
      if (!m.whole || m.basis === "statement" || m.to >= today) continue;
      const days = daysFrom(m.to, today);
      if (days < settings.statementYellowDays) continue;
      const finding: Finding = {
        fingerprint: `statements:${line.account.id}:${m.month}`, rule: "statements", needs: ["view_expenses"],
        level: settings.statementRedDays !== null && days >= settings.statementRedDays ? "red" : "yellow",
        detail: { account: accountName(line.account), accountId: line.account.id, month: m.month, days },
      };
      if (settings.statementReminderDays !== null) finding.remindDays = settings.statementReminderDays;
      out.push(finding);
    }
  }
  return { detail: { unconfigured, notApplicable, ...(unconfigured > 0 ? { requirement: "not_configured" } : {}) } };
};

const DOCUMENT_PARTS = [
  ["income", "view_income"], ["expenses", "view_expenses"], ["statements", "view_expenses"], ["payments", "view_expenses"], ["charity", "view_charity"],
] as const;
const documents: Check = ({ data }, out) => {
  const und = data.undocumented;
  if (!und) return { state: "unknown" };
  let unknown = 0;
  for (const [part, need] of DOCUMENT_PARTS) {
    const count = und[part];
    if (count === null) { unknown += 1; continue; }
    if (count > 0) out.push({ fingerprint: `documents:${part}`, rule: "documents", level: "yellow", needs: ["view_documents", need], detail: { part, count } });
  }
  if (unknown > 0) return { state: "unknown" };
};

const reconciliation: Check = ({ data, settings, today, balances }, out) => {
  const withStatements = settings.reconcileYellowPercent !== null;
  const withBalances = settings.balanceYellowPercent !== null;
  if (!withStatements && !withBalances) return { state: "not_configured" };
  const e = data.expenses;
  if (!e) return { state: "unknown" };
  // A part that is configured but could not be read leaves the whole rule unknown: nothing is opened or resolved.
  if (withBalances && !balances) return { state: "unknown" };
  const detail: Detail = {};
  // 1. Each confirmed statement against the provider's own figures of its month.
  if (!withStatements) detail["statements"] = "not_configured";
  else {
    let notComparable = 0;
    for (const s of e.statements) {
      if (monthEnd(s.month) >= today) continue;
      const account = e.accounts.find((a) => a.id === s.accountId);
      const month = e.months.find((m) => m.accountId === s.accountId && m.month === s.month);
      const statement = toUnits(s.amount);
      if (!account || !month || s.amount === null || statement === null || s.currency !== account.currency || month.unknownOps > 0 || month.otherOps + month.summariesOther > 0) {
        notComparable += 1; continue;
      }
      const gap = statementGap(s.amount, month);
      const units = toUnits(gap);
      if (gap === null || units === null) { notComparable += 1; continue; }
      if (units === 0n) continue;
      // Against a statement of zero any difference is beyond every percentage.
      const percent = percentOf(units, abs(statement));
      if (percent !== null && !reaches(percent, settings.reconcileYellowPercent)) continue;
      out.push({
        fingerprint: `reconciliation:${s.accountId}:${s.month}`, rule: "reconciliation", needs: ["view_expenses"],
        level: settings.reconcileRedPercent !== null && (percent === null || reaches(percent, settings.reconcileRedPercent)) ? "red" : "yellow",
        detail: { account: accountName(account), accountId: s.accountId, month: s.month, currency: account.currency, difference: gap, percent },
      });
    }
    detail["notComparable"] = notComparable;
  }
  // 2. The calculated balance of each completed month against the recorded one. Only what `balanceCheck`
  // could really compare becomes a warning; an estimate is named as one and is never urgent.
  if (!withBalances || !balances) detail["balances"] = "not_configured";
  else {
    let compared = 0;
    let insufficient = 0;
    let noBalance = 0;
    let outdated = 0;
    const minimum = toUnits(settings.balanceMinAmount);
    for (const r of balances.rows) {
      const account = e.accounts.find((a) => a.id === r.accountId);
      if (!account) continue;
      const check = balanceCheck(r, e.months.find((m) => m.accountId === r.accountId && m.month === r.month), e.providerTotals);
      if (check.kind === "insufficient") {
        if (check.limits.includes("no_opening") || check.limits.includes("no_closing")) noBalance += 1;
        else if (check.limits.includes("outdated") || check.limits.includes("not_consolidated")) outdated += 1;
        else insufficient += 1;
        continue;
      }
      compared += 1;
      const difference = toUnits(check.difference);
      const confirmed = toUnits(check.confirmed);
      if (check.kind === "match" || difference === null || confirmed === null || difference === 0n) continue;
      if (minimum !== null && abs(difference) < minimum) continue;
      // Against a confirmed balance of zero any difference is beyond every percentage.
      const percent = percentOf(difference, abs(confirmed));
      if (percent !== null && !reaches(percent, settings.balanceYellowPercent)) continue;
      const urgent = check.kind === "difference" && settings.balanceRedPercent !== null && (percent === null || reaches(percent, settings.balanceRedPercent));
      out.push({
        fingerprint: `balance:${r.accountId}:${r.month}`, rule: "reconciliation", needs: ["view_expenses"], level: urgent ? "red" : "yellow",
        detail: {
          part: check.kind === "estimated" ? "balance_estimated" : "balance", account: accountName(account), accountId: r.accountId, month: r.month,
          currency: account.currency, difference: check.difference, percent, calculated: check.calculated, confirmed: check.confirmed,
        },
      });
    }
    detail["balancesCompared"] = compared;
    detail["balancesNoReading"] = noBalance;
    detail["balancesOutdated"] = outdated;
    detail["balancesInsufficient"] = insufficient + balances.skipped;
    // The provider totals are read with a limit; beyond it a total reaching into a month could be missed.
    if (e.providerTotalsMore) detail["balanceTotals"] = "incomplete";
  }
  return { detail };
};

const charity: Check = ({ data }, out) => {
  const c = data.charity;
  if (!c) return { state: "unknown" };
  const add = (part: string, detail: Detail) => out.push({ fingerprint: `charity:${part}`, rule: "charity", level: "yellow", needs: ["view_charity"], detail: { part, ...detail } });
  if (c.attention.affected > 0) add("affected", { count: c.attention.affected });
  if (c.attention.confirmedWithoutTransfer > 0) add("confirmed_without_transfer", { count: c.attention.confirmedWithoutTransfer });
  if (c.attention.transferWithoutConfirmation > 0) add("transfer_without_confirmation", { count: c.attention.transferWithoutConfirmation });
  const d = charityDifference(c.state, c.lifetime);
  if (d.difference === null) add("difference_unknown", {});
  else if (toUnits(d.difference) !== 0n) add("difference", { amount: d.difference, currency: "EUR" });
  if (d.otherCurrencies.length > 0) add("other_currencies", { count: d.otherCurrencies.length });
};

const conversions: Check = ({ data, view }, out) => {
  const c = view.consolidated;
  if (!c) return { state: "unknown" };
  const add = (part: string, need: AccountingPermission, count: number) => {
    if (count > 0) out.push({ fingerprint: `conversions:${part}`, rule: "conversions", level: "yellow", needs: [need], detail: { part, count, currency: data.reportingCurrency } });
  };
  add("income", "view_income", c.income.missing + c.refunds.missing + c.fees.missing);
  add("expenses", "view_expenses", c.expenses.missing + c.payments.missing);
  add("charity", "view_charity", c.charity.missing);
  add("provider", "view_expenses", view.providers.filter((l) => l.account.currency !== data.reportingCurrency && (l.reported !== null || l.estimated !== null)).length);
};

const increase: Check = ({ settings, lastMonth, monthBefore }, out) => {
  if (settings.increaseYellowPercent === null) return { state: "not_configured" };
  if (!lastMonth || !monthBefore || !lastMonth.ready || !monthBefore.ready) return { state: "unknown" };
  const before = new Map(expenseBreakdown(monthBefore, "category").map((l) => [`${l.key}\u0000${l.currency}\u0000${l.basis}`, l] as const));
  const minimum = toUnits(settings.increaseMinAmount);
  let notComparable = 0;
  for (const line of expenseBreakdown(lastMonth, "category")) {
    const now = toUnits(line.money.amount);
    const earlier = before.get(`${line.key}\u0000${line.currency}\u0000${line.basis}`);
    const was = earlier ? toUnits(earlier.money.amount) : null;
    // Only like with like: the same category, currency and kind of figure, both fully known. A month with no
    // earlier figure, an earlier figure of zero or an unknown amount is not an increase by a percentage.
    if (now === null || was === null || was <= 0n || line.money.unknown > 0 || (earlier?.money.unknown ?? 0) > 0) { notComparable += 1; continue; }
    const change = now - was;
    if (change <= 0n || (minimum !== null && change < minimum)) continue;
    const percent = percentOf(change, was);
    if (percent === null || !reaches(percent, settings.increaseYellowPercent)) continue;
    const category = lastMonth.categories.find((c) => c.id === line.key);
    out.push({
      fingerprint: `increase:${lastMonth.from}:${line.key || "none"}:${line.currency}:${line.basis}`, rule: "increase", needs: ["view_expenses"],
      level: settings.increaseRedPercent !== null && reaches(percent, settings.increaseRedPercent) ? "red" : "yellow",
      detail: {
        from: lastMonth.from, to: lastMonth.to, category: category?.name ?? null, currency: line.currency, basis: line.basis,
        before: earlier?.money.amount ?? null, now: line.money.amount, percent,
      },
    });
  }
  return { detail: { month: lastMonth.from, notComparable } };
};

const totals: Check = ({ data, view, settings, today, now }, out) => {
  const add = (part: string, need: AccountingPermission, level: WarningLevel, detail: Detail) =>
    out.push({ fingerprint: `totals:${part}`, rule: "totals", level, needs: [need], detail: { part, ...detail } });
  if (data.income && !data.income.ready) add("records_income", "view_income", "yellow", {});
  if (data.expenses && !data.expenses.ready) add("records_expenses", "view_expenses", "yellow", {});
  if (data.charity && !data.charity.ready) add("records_charity", "view_charity", "yellow", {});
  const missing = view.providers.reduce((sum, l) => sum + l.missingMonths.length + l.missingDays.length, 0);
  if (missing > 0) add("provider_missing", "view_expenses", "yellow", { count: missing });
  if (data.credits && data.credits.missingMonths.length > 0) add("credits_missing", "view_overview", "yellow", { count: data.credits.missingMonths.length });
  // A finished month worked out before it ended does not hold the whole month, whatever the freshness setting says.
  const current = firstOfMonth(today);
  const months = data.expenses?.months ?? [];
  const early = months.filter((m) => m.month < current && m.computedAt.slice(0, 10) <= monthEnd(m.month)).length;
  if (early > 0) add("provider_early", "view_expenses", "yellow", { count: early });
  const yellow = settings.freshnessYellowHours;
  if (yellow === null) return { detail: { freshness: "not_configured" } };
  const age = (at: string | null): number | null => (at ? hoursFrom(at, now) : null);
  const levelOf = (hours: number): WarningLevel => (settings.freshnessRedHours !== null && hours >= settings.freshnessRedHours ? "red" : "yellow");
  let oldest = 0;
  let outdated = 0;
  for (const m of months) {
    if (m.month !== current) continue;
    const hours = age(m.computedAt);
    if (hours !== null && hours >= yellow) { outdated += 1; oldest = Math.max(oldest, hours); }
  }
  if (outdated > 0) add("provider_outdated", "view_expenses", levelOf(oldest), { count: outdated, hours: Math.floor(oldest) });
  const creditHours = data.credits ? age(data.credits.computedAt) : null;
  if (creditHours !== null && creditHours >= yellow) add("credits_outdated", "view_overview", levelOf(creditHours), { hours: Math.floor(creditHours) });
  if (!data.expenses || !data.income || !data.charity || !data.credits) return { state: "unknown" };
};

const processing: Check = ({ data, settings, now }, out) => {
  const income = data.income;
  if (!income) return { state: "unknown" };
  let disabled = 0;
  for (const c of income.connections) {
    const state = connectionState(c, income.importsEnabled);
    // Recording that the owner has not authorized is switched off. That is its expected state, not a failure.
    if (state === "locked") { disabled += 1; continue; }
    if (state === "error") {
      out.push({ fingerprint: `processing:failed:${c.key}`, rule: "processing", level: "red", needs: ["view_income"],
        detail: { part: "failed", connection: c.key, at: c.lastErrorAt, waiting: c.waiting } });
      continue;
    }
    const hours = c.waiting > 0 && c.lastRecordedAt ? hoursFrom(c.lastRecordedAt, now) : null;
    if (hours !== null && settings.freshnessYellowHours !== null && hours >= settings.freshnessYellowHours) {
      out.push({ fingerprint: `processing:delayed:${c.key}`, rule: "processing", level: "yellow", needs: ["view_income"],
        detail: { part: "delayed", connection: c.key, hours: Math.floor(hours), waiting: c.waiting } });
    }
  }
  return { detail: { disabled, connections: income.connections.length, delays: settings.freshnessYellowHours === null ? "not_configured" : "checked" } };
};

const CHECKS: Partial<Record<ControlRule, Check>> = { unpaid, statements, documents, reconciliation, charity, conversions, increase, totals, processing };

/**
 * Looks at the answers the accounting pages show and names what needs attention. A rule that is switched
 * off, has no setting or could not be read reports exactly that and produces no finding — so its earlier
 * warnings are neither confirmed nor resolved by this run.
 */
export function detect(input: ControlInput): ControlOutcome {
  const results: RuleResult[] = [];
  const findings: Finding[] = [];
  for (const rule of CONTROL_RULES) {
    // Provider warnings are read where they are recorded, when the page is opened; a run never copies them.
    if (rule === "provider_warnings") continue;
    if (!ruleOn(input.settings, rule)) { results.push({ rule, state: "disabled", detail: {} }); continue; }
    const check = CHECKS[rule];
    if (!check || !input.data || !input.view) { results.push({ rule, state: "unknown", detail: {} }); continue; }
    const found: Finding[] = [];
    let answer: ReturnType<Check>;
    try {
      answer = check({ ...input, data: input.data, view: input.view }, found);
    } catch {
      results.push({ rule, state: "unknown", detail: {} });
      continue;
    }
    const state = answer?.state ?? (found.length > 0 ? "problems" : "ok");
    results.push({ rule, state, detail: answer?.detail ?? {} });
    if (state === "ok" || state === "problems") findings.push(...found);
  }
  return { results, findings };
}

// ---- What the page shows ----
export interface ControlEvent { event: string; level: WarningLevel; at: string }
export interface ControlWarning {
  id: string; rule: ControlRule; level: WarningLevel; firstLevel: WarningLevel; detail: Detail;
  openedAt: string; updatedAt: string; lastSeenAt: string; acknowledgedAt: string | null; resolvedAt: string | null;
  resolution: "cleared" | "rule_off" | null; events: ControlEvent[];
}
export interface ProviderWarningRow { id: string; accountId: string; account: string; kind: string; level: string; openedAt: string }
export interface ProviderWarnings { red: number; yellow: number; rows: ProviderWarningRow[] }
export interface RuleLine { rule: ControlRule; state: RuleState | "never"; detail: Detail; checkedAt: string | null; completedAt: string | null }
export interface ControlRunState { running: boolean; lastAttemptAt: string | null; lastSuccessAt: string | null; lastErrorAt: string | null; lastTrigger: string | null }
export type ControlView = "summary" | "active" | "history";
export interface ControlData {
  rights: AccountingRights; canManage: boolean; now: string;
  settings: ControlSettings; state: ControlRunState;
  /** Open warnings the person may see, provider warnings included. */
  red: number; yellow: number;
  rules: RuleLine[];
  /** Null = the person may not see expenses, or the rule is switched off. */
  provider: ProviderWarnings | null;
  view: ControlView; rows: ControlWarning[]; total: number; limit: number; offset: number;
}

export type ControlLevel = "off" | "green" | "yellow" | "red" | "unknown";
export type ControlReason = "never_checked" | "last_failed" | "delayed" | "rules_unknown" | "rules_not_configured" | "rules_partial" | "accounts_unconfigured";
export interface ControlStatus { level: ControlLevel; reasons: ControlReason[] }
/**
 * The status a person is shown. Red and yellow come from open warnings. Green needs a completed check and
 * every visible rule really checked; anything less is "unknown" — never green by default.
 */
export function controlStatus(d: Pick<ControlData, "settings" | "state" | "red" | "yellow" | "rules" | "now">): ControlStatus {
  if (!d.settings.enabled) return { level: "off", reasons: [] };
  const reasons: ControlReason[] = [];
  const { lastSuccessAt, lastErrorAt } = d.state;
  if (!lastSuccessAt) reasons.push("never_checked");
  else {
    if (lastErrorAt && lastErrorAt > lastSuccessAt) reasons.push("last_failed");
    const hours = hoursFrom(lastSuccessAt, d.now);
    // Twice the configured interval without a completed check means the automatic checks are not arriving.
    if (d.settings.intervalMinutes !== null && hours !== null && hours * 60 > d.settings.intervalMinutes * 2) reasons.push("delayed");
  }
  const live = d.rules.filter((r) => r.state !== "disabled");
  if (live.some((r) => r.state === "unknown" || r.state === "never")) reasons.push("rules_unknown");
  if (live.some((r) => r.state === "not_configured")) reasons.push("rules_not_configured");
  if (live.some((r) => Object.entries(r.detail).some(([key, value]) => key !== "requirement" && (value === "not_configured" || value === "incomplete")))) reasons.push("rules_partial");
  // A provider account nobody decided about is neither a problem nor checked: never green over it.
  if (live.some((r) => r.detail["requirement"] === "not_configured")) reasons.push("accounts_unconfigured");
  const level: ControlLevel = d.red > 0 ? "red" : d.yellow > 0 ? "yellow" : reasons.length > 0 ? "unknown" : "green";
  return { level, reasons };
}

// ---- Input ----
export const CONTROL_PAGE = 20;
export const controlQuerySchema = z.object({
  view: z.enum(["summary", "active", "history"]), level: z.enum(["yellow", "red"]).nullable(), rule: z.enum(CONTROL_RULES).nullable(),
  page: z.number().int().min(1).max(100_000),
});
export type ControlQuery = z.infer<typeof controlQuerySchema>;
export type ControlRun = { ok: true; opened: number; changed: number; resolved: number } | { ok: false; code: string };

// ---- Page address ----
export const CONTROL_TABS = ["active", "history", "settings"] as const;
export type ControlTab = (typeof CONTROL_TABS)[number];
export interface ControlSearch { tab?: ControlTab; level?: WarningLevel; rule?: ControlRule; page?: number }
export type ControlPatch = { [K in keyof ControlSearch]?: ControlSearch[K] | null };
export function controlSearch(raw: Record<string, unknown>): ControlSearch {
  const out: ControlSearch = {};
  const tab = raw["tab"];
  if (tab === "history" || tab === "settings") out.tab = tab;
  const level = raw["level"];
  if (level === "yellow" || level === "red") out.level = level;
  if (isControlRule(raw["rule"])) out.rule = raw["rule"];
  const page = Number(raw["page"]);
  if (Number.isInteger(page) && page > 1 && page <= 100_000) out.page = page;
  return out;
}
export function mergeControlSearch(prev: ControlSearch, patch: ControlPatch): ControlSearch {
  const merged: Record<string, unknown> = { ...prev };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null || value === undefined) delete merged[key]; else merged[key] = value;
  }
  return controlSearch(merged);
}
