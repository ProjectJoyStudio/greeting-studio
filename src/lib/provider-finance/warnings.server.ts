// Financial warnings (order 33.2), server side. The rules live in the database function
// provider_finance_warnings_evaluate: every monitored account is judged on its own currency,
// reference amount, thresholds, billing method and data source, so a new account or provider is
// included without any change here. Warnings are administrative information only: nothing in this
// file stops, cancels or changes an order, a generator, a credit or a payment, and it contacts no provider.
import {
  WARNING_EVENTS, WARNING_KINDS, WARNING_LEVELS, WARNING_RELIABILITIES,
  type FinanceBell, type FinanceWarning, type FinanceWarnings, type WarningEvent, type WarningEventKind, type WarningKind, type WarningLevel,
  type WarningReliability,
} from "./model";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;
type Row = Record<string, unknown>;
async function service(): Promise<Loose> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}
const text = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
/** A recorded number, or null. A missing value never becomes 0. */
const amount = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | null => (typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : null);

/**
 * Brings the warnings up to date with the recorded data. Called after every provider update, after
 * every record made by hand and by the schedule. Never throws: a failed evaluation leaves the
 * existing warnings as they are.
 */
export async function evaluateWarnings(): Promise<void> {
  try {
    const { engineProviders } = await import("./admin.server");
    const { error } = await (await service()).rpc("provider_finance_warnings_evaluate", { p_engines: await engineProviders() });
    if (error) console.error("Provider finance: the warnings could not be evaluated; existing warnings are unchanged.", error.message);
  } catch (err) {
    console.error("Provider finance: the warnings could not be evaluated; existing warnings are unchanged.", err instanceof Error ? err.message : err);
  }
}

function warningRow(row: Row, events: Row[]): FinanceWarning | null {
  const kind = oneOf<WarningKind>(WARNING_KINDS, row["kind"]);
  const level = oneOf<WarningLevel>(WARNING_LEVELS, row["level"]);
  const id = text(row["id"]);
  const account = row["provider_finance_accounts"] as Row | null;
  if (!kind || !level || !id) return null;
  const snap = (row["snapshot"] && typeof row["snapshot"] === "object" ? row["snapshot"] : {}) as Row;
  const history: WarningEvent[] = [];
  for (const e of events) {
    const event = oneOf<WarningEventKind>(WARNING_EVENTS, e["event"]);
    const eventLevel = oneOf<WarningLevel>(WARNING_LEVELS, e["level"]);
    if (e["warning_id"] === id && event && eventLevel) history.push({ event, level: eventLevel, at: String(e["created_at"]) });
  }
  return {
    id, accountId: String(row["account_id"]), providerName: String(account?.["provider_name"] ?? ""), serviceName: String(account?.["service_name"] ?? ""),
    kind, level, firstLevel: oneOf<WarningLevel>(WARNING_LEVELS, row["first_level"]) ?? level,
    amount: amount(snap["amount"]), currency: text(snap["currency"]), unit: text(snap["unit"]), reference: amount(snap["reference"]),
    thresholdPercent: amount(snap["threshold_percent"]), remainingPercent: amount(snap["remaining_percent"]),
    reliability: oneOf<WarningReliability>(WARNING_RELIABILITIES, snap["reliability"]), outdated: snap["outdated"] === true,
    valueAt: text(snap["value_at"]), errorCode: text(snap["error"]), unknownCount: amount(snap["unknown"]),
    openedAt: String(row["opened_at"]), updatedAt: String(row["updated_at"]), resolvedAt: text(row["resolved_at"]), events: history,
  };
}

const COLUMNS = "id, account_id, kind, level, first_level, snapshot, opened_at, updated_at, resolved_at, provider_finance_accounts(provider_name, service_name)";
/** Open warnings (most severe first) and the newest resolved ones, each with its history. */
export async function listWarnings(): Promise<FinanceWarnings> {
  const db = await service();
  const [open, resolved] = await Promise.all([
    db.from("provider_finance_warnings").select(COLUMNS).is("resolved_at", null).order("opened_at", { ascending: false }).limit(500),
    db.from("provider_finance_warnings").select(COLUMNS).not("resolved_at", "is", null).order("resolved_at", { ascending: false }).order("id", { ascending: false }).limit(100),
  ]);
  if (open.error || resolved.error) {
    console.error("Provider finance warnings could not be read.", open.error ?? resolved.error);
    throw new Error("unavailable");
  }
  const rows = [...((open.data ?? []) as Row[]), ...((resolved.data ?? []) as Row[])];
  const ids = rows.map((r) => String(r["id"]));
  let events: Row[] = [];
  if (ids.length) {
    const found = await db.from("provider_finance_warning_events").select("warning_id, event, level, created_at").in("warning_id", ids)
      .order("created_at", { ascending: true }).limit(5000);
    if (found.error) console.error("Provider finance: the warning history could not be read.", found.error);
    else events = (found.data ?? []) as Row[];
  }
  const map = (list: Row[]) => list.map((r) => warningRow(r, events)).filter((w): w is FinanceWarning => w !== null);
  const rank = (w: FinanceWarning) => WARNING_LEVELS.indexOf(w.level);
  return {
    open: map((open.data ?? []) as Row[]).sort((a, b) => rank(b) - rank(a) || b.openedAt.localeCompare(a.openedAt)),
    resolved: map((resolved.data ?? []) as Row[]),
    now: new Date().toISOString(),
  };
}

/** What the header indicator shows: open low-balance or quota warnings, other open warnings, monitored accounts. */
export async function bellState(): Promise<FinanceBell> {
  const db = await service();
  const [open, accounts] = await Promise.all([
    db.from("provider_finance_warnings").select("kind").is("resolved_at", null).limit(1000),
    db.from("provider_finance_accounts").select("id", { count: "exact", head: true }).eq("monitoring", true),
  ]);
  if (open.error || accounts.error) throw new Error("unavailable");
  const kinds = ((open.data ?? []) as Array<{ kind: string }>).map((r) => r.kind);
  const funds = kinds.filter((k) => k === "balance" || k === "quota").length;
  return { funds, other: kinds.length - funds, accounts: Number(accounts.count ?? 0) };
}
