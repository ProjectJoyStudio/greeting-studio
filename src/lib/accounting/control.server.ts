// Project Joy Accounting, Financial Control, server side (Order 35.6). Reached only through
// control.functions.ts and the scheduler's address. A run reads what the accounting pages read (through
// `financialsData` and `expensesData`, with the owner's unrestricted view), names what needs attention and
// hands the result to the database, which opens, changes and resolves warnings in one transaction. A run
// contacts no provider, starts no payment, changes no financial record and deletes nothing.
import {
  CONTROL_PAGE, CONTROL_RULES, detect, isControlRule, ruleOn, ruleVisible, shiftMonth,
  type ControlData, type ControlEvent, type ControlQuery, type ControlRun, type ControlSettings, type ControlSettingsInput, type ControlWarning,
  type Detail, type ProviderWarnings, type RuleLine, type RuleState, type WarningLevel,
} from "./control";
import { monthEnd, type ExpensesData } from "./expenses";
import { ACCOUNTING_PERMISSIONS, hasAccounting, type AccountingRights, type AccountingSave } from "./model";
import { buildOverview, type FinancialsData } from "./overview";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;
type Raw = Record<string, unknown>;
async function service(): Promise<Loose> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}
const text = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const whole = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) ? v : null);
const count = (v: unknown): number => { const n = Number(v); return Number.isSafeInteger(n) && n >= 0 ? n : 0; };
const object = (v: unknown): Raw => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : {});
const list = (v: unknown): Raw[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Raw[]) : []);
const level = (v: unknown): WarningLevel => (v === "red" ? "red" : "yellow");
const RULE_STATES: readonly RuleState[] = ["ok", "problems", "unknown", "not_configured", "disabled"];
function detailOf(v: unknown): Detail {
  const out: Detail = {};
  for (const [key, value] of Object.entries(object(v))) {
    if (typeof value === "string" || value === null) out[key] = value;
    else if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
  }
  return out;
}
function settingsOf(v: unknown): ControlSettings {
  const r = object(v);
  const rules: ControlSettings["rules"] = {};
  for (const [key, value] of Object.entries(object(r["rules"]))) if (isControlRule(key) && value === false) rules[key] = false;
  return {
    enabled: r["enabled"] === true, rules, intervalMinutes: whole(r["intervalMinutes"]), startDate: text(r["startDate"]),
    statementYellowDays: whole(r["statementYellowDays"]), statementRedDays: whole(r["statementRedDays"]), statementReminderDays: whole(r["statementReminderDays"]),
    increaseYellowPercent: text(r["increaseYellowPercent"]), increaseRedPercent: text(r["increaseRedPercent"]), increaseMinAmount: text(r["increaseMinAmount"]),
    freshnessYellowHours: whole(r["freshnessYellowHours"]), freshnessRedHours: whole(r["freshnessRedHours"]),
    reconcileYellowPercent: text(r["reconcileYellowPercent"]), reconcileRedPercent: text(r["reconcileRedPercent"]),
    balanceYellowPercent: text(r["balanceYellowPercent"]), balanceRedPercent: text(r["balanceRedPercent"]), balanceMinAmount: text(r["balanceMinAmount"]),
    version: whole(r["version"]) ?? 1,
  };
}

/** What the page and the indicator show to one person. The database returns only warnings the person may see. */
export async function controlData(actor: string, rights: AccountingRights, query: ControlQuery): Promise<ControlData> {
  const db = await service();
  const { data, error } = await db.rpc("accounting_control_read", { p_actor: actor, p_filter: {
    view: query.view, level: query.level, rule: query.rule, limit: String(CONTROL_PAGE), offset: String((query.page - 1) * CONTROL_PAGE),
  } });
  const row = object(data);
  if (error || row["ok"] !== true) throw new Error(text(row["error"]) === "forbidden" ? "forbidden" : "unavailable");
  const settings = settingsOf(row["settings"]);
  const checks = new Map(list(row["checks"]).map((c) => [String(c["rule"]), c] as const));
  const p = row["provider"] === null || row["provider"] === undefined ? null : object(row["provider"]);
  const provider: ProviderWarnings | null = p ? {
    red: count(p["red"]), yellow: count(p["yellow"]),
    rows: list(p["rows"]).map((w) => ({
      id: String(w["id"]), accountId: String(w["accountId"]), account: [text(w["provider"]), text(w["service"])].filter(Boolean).join(" · "),
      kind: String(w["kind"]), level: String(w["level"]), openedAt: String(w["openedAt"]),
    })),
  } : null;
  // Only the rules of sections the person may open are named, so a rule's state tells nothing about the others.
  const rules: RuleLine[] = CONTROL_RULES.filter((rule) => ruleVisible(rights, rule)).map((rule) => {
    if (!ruleOn(settings, rule)) return { rule, state: "disabled", detail: {}, checkedAt: null, completedAt: null };
    if (rule === "provider_warnings") {
      // Read live from Provider Finance: no stored result exists for it.
      return { rule, state: provider ? (provider.red + provider.yellow > 0 ? "problems" : "ok") : "unknown", detail: {}, checkedAt: text(row["now"]), completedAt: text(row["now"]) };
    }
    const c = checks.get(rule);
    const state = c ? RULE_STATES.find((s) => s === c["state"]) : undefined;
    return c && state ? { rule, state, detail: detailOf(c["detail"]), checkedAt: text(c["checkedAt"]), completedAt: text(c["completedAt"]) }
      : { rule, state: "never", detail: {}, checkedAt: null, completedAt: null };
  });
  const st = object(row["state"]);
  const rows: ControlWarning[] = list(row["rows"]).flatMap((w) => {
    const rule = w["rule"];
    if (!isControlRule(rule)) return [];
    const events: ControlEvent[] = list(w["events"]).map((e) => ({ event: String(e["event"]), level: level(e["level"]), at: String(e["at"]) }));
    const resolution = w["resolution"] === "cleared" || w["resolution"] === "rule_off" ? w["resolution"] : null;
    return [{
      id: String(w["id"]), rule, level: level(w["level"]), firstLevel: level(w["firstLevel"]), detail: detailOf(w["detail"]),
      openedAt: String(w["openedAt"]), updatedAt: String(w["updatedAt"]), lastSeenAt: String(w["lastSeenAt"]),
      acknowledgedAt: text(w["acknowledgedAt"]), resolvedAt: text(w["resolvedAt"]), resolution, events,
    }];
  });
  return {
    rights, canManage: hasAccounting(rights, "manage_control"), now: String(row["now"]), settings,
    state: {
      running: st["running"] === true, lastAttemptAt: text(st["lastAttemptAt"]), lastSuccessAt: text(st["lastSuccessAt"]),
      lastErrorAt: text(st["lastErrorAt"]), lastTrigger: text(st["lastTrigger"]),
    },
    red: count(row["red"]) + (provider?.red ?? 0), yellow: count(row["yellow"]) + (provider?.yellow ?? 0),
    rules, provider, view: query.view, rows, total: count(row["total"]), limit: CONTROL_PAGE, offset: (query.page - 1) * CONTROL_PAGE,
  };
}

function saved(result: { data: unknown; error: unknown }): AccountingSave {
  const row = object(result.data);
  if (result.error || Object.keys(row).length === 0) return { ok: false, code: "failed" };
  return row["ok"] === true ? { ok: true } : { ok: false, code: text(row["error"]) ?? "failed" };
}
/** Saves the settings. The database checks the right again and writes the action history with the earlier values. */
export async function saveControlSettings(actor: string, value: ControlSettingsInput): Promise<AccountingSave> {
  const { version, ...rest } = value;
  const db = await service();
  return saved(await db.rpc("accounting_control_settings_save", { p_actor: actor, p_value: rest, p_expected_version: version }));
}
/** "Seen" is a note; the warning stays open until the data no longer shows the problem. */
export async function acknowledgeWarning(actor: string, warningId: string): Promise<AccountingSave> {
  const db = await service();
  return saved(await db.rpc("accounting_control_acknowledge", { p_actor: actor, p_warning: warningId }));
}

/**
 * One run of the checks. `actor` null = the scheduler. The database decides whether a run may start
 * (monitoring on, start date set, no other run, and for the scheduler the interval) and holds it for at
 * most five minutes; a run that fails records the failure and leaves every warning as it was. Repeating a
 * run is harmless: the same problem is found again and nothing is opened twice.
 */
export async function runControl(actor: string | null): Promise<ControlRun> {
  const db = await service();
  const claim = await db.rpc("accounting_control_claim", { p_manual: actor !== null, p_actor: actor });
  const c = object(claim.data);
  if (claim.error || c["ok"] !== true) return { ok: false, code: text(c["error"]) ?? "unavailable" };
  const token = text(c["token"]);
  const reader = text(c["reader"]);
  const today = text(c["today"]);
  const settings = settingsOf(c["settings"]);
  const fail = async (code: string): Promise<ControlRun> => {
    await db.rpc("accounting_control_finish", { p_token: token, p_ok: false, p_error: code, p_results: [], p_findings: [] });
    return { ok: false, code: "check_failed" };
  };
  if (!token || !reader || !today || !settings.startDate) return fail("invalid_claim");
  try {
    // The owner's unrestricted view: what each person is then shown is decided when they read.
    const rights: AccountingRights = { superAdmin: true, permissions: [...ACCOUNTING_PERMISSIONS] };
    const [overviewApi, expensesApi] = await Promise.all([import("./overview.server"), import("./expenses.server")]);
    const last = shiftMonth(today, -1);
    const before = shiftMonth(today, -2);
    const month = (first: string): Promise<ExpensesData | null> =>
      expensesApi.expensesData(reader, rights, { period: "custom", from: first, to: monthEnd(first), department: null }).catch(() => null);
    // Balances are read only when their threshold is set and the rule is on: nothing is read for a check that will not run.
    const wantBalances = settings.balanceYellowPercent !== null && ruleOn(settings, "reconciliation");
    const [data, lastMonth, monthBefore, balances] = await Promise.all([
      overviewApi.financialsData(reader, rights, { period: "custom", from: settings.startDate, to: today, compare: false, purpose: "overview" })
        .catch((): FinancialsData | null => null),
      month(last), month(before),
      wantBalances ? expensesApi.balanceReviews(reader, settings.startDate).catch(() => null) : Promise.resolve(undefined),
    ]);
    const outcome = detect({
      settings, today, now: text(c["now"]) ?? new Date().toISOString(), data, view: data ? buildOverview(data) : null, lastMonth, monthBefore,
      ...(balances === undefined ? {} : { balances }),
    });
    const finish = await db.rpc("accounting_control_finish", {
      p_token: token, p_ok: true, p_error: null, p_results: outcome.results, p_findings: outcome.findings,
    });
    const f = object(finish.data);
    if (finish.error || f["ok"] !== true || f["failed"] === true) return { ok: false, code: "check_failed" };
    return { ok: true, opened: count(f["opened"]), changed: count(f["changed"]), resolved: count(f["resolved"]) };
  } catch (err) {
    console.error("Financial Control: the check could not be completed; existing warnings are unchanged.", err instanceof Error ? err.message : err);
    return fail("read_failed");
  }
}
