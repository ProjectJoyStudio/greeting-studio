// Project Joy Accounting: automatic processes, server side (Order 35.7.1). Reached only through
// processes.functions.ts and the one scheduler address. The processes themselves are the existing
// accounting functions; this file only decides which of them is due, runs them one after another and
// records what really happened. No provider or bank is contacted and no payment or credit is touched.
import { isProcessKey, PROCESS_KEYS, type AccountingProcess, type ProcessesData, type ProcessInput, type ProcessKey, type ProcessResult } from "./processes";
import type { AccountingSave } from "./model";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;
type Raw = Record<string, unknown>;
async function service(): Promise<Loose> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}
const text = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const object = (v: unknown): Raw => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : {});
const RESULTS: readonly ProcessResult[] = ["ok", "failed", "skipped"];

/** What the Super Admin is shown. The database refuses everyone else. */
export async function processesData(actor: string): Promise<ProcessesData> {
  const db = await service();
  const { data, error } = await db.rpc("accounting_processes_read", { p_actor: actor });
  const row = object(data);
  if (error || row["ok"] !== true) throw new Error(text(row["error"]) === "forbidden" ? "forbidden" : "unavailable");
  const rows: AccountingProcess[] = (Array.isArray(row["rows"]) ? row["rows"] : []).flatMap((item: unknown) => {
    const r = object(item);
    const key = r["key"];
    if (!isProcessKey(key)) return [];
    const interval = r["intervalMinutes"];
    return [{
      key, enabled: r["enabled"] === true, intervalMinutes: typeof interval === "number" && Number.isInteger(interval) ? interval : null,
      locked: r["locked"] === true, running: r["running"] === true,
      lastAttemptAt: text(r["lastAttemptAt"]), lastFinishedAt: text(r["lastFinishedAt"]), lastSuccessAt: text(r["lastSuccessAt"]),
      lastResult: RESULTS.find((x) => x === r["lastResult"]) ?? null, lastNote: text(r["lastNote"]),
      lastError: text(r["lastError"]), lastErrorAt: text(r["lastErrorAt"]), version: Number(r["version"]) || 1,
    }];
  });
  return {
    now: String(row["now"]), schedulerLastCallAt: text(row["schedulerLastCallAt"]),
    monitoringOn: row["monitoringOn"] === true, monitoringStart: row["monitoringStart"] === true, rows,
  };
}

/** Saves one process. The database checks the Super Admin again and writes the action history. */
export async function saveProcess(actor: string, value: ProcessInput): Promise<AccountingSave> {
  const db = await service();
  const { data, error } = await db.rpc("accounting_process_set", {
    p_actor: actor, p_key: value.key, p_enabled: value.enabled, p_interval: value.intervalMinutes, p_expected_version: value.version,
  });
  const row = object(data);
  if (error || Object.keys(row).length === 0) return { ok: false, code: "failed" };
  return row["ok"] === true ? { ok: true } : { ok: false, code: text(row["error"]) ?? "failed" };
}

type Outcome = { result: ProcessResult; code: string | null };
const done: Outcome = { result: "ok", code: null };
const failed = (code: string): Outcome => ({ result: "failed", code });
// Financial Control answers these when a check was not possible, which is not a failure of the run.
const CONTROL_NOT_POSSIBLE = new Set(["off", "not_configured", "busy"]);

/** The existing accounting functions, one per process. Nothing here calculates or reads on its own. */
const RUNNERS: Record<ProcessKey, () => Promise<Outcome>> = {
  control: async () => {
    const run = await (await import("./control.server")).runControl(null);
    if (run.ok) return done;
    return CONTROL_NOT_POSSIBLE.has(run.code) ? { result: "skipped", code: run.code } : failed(run.code);
  },
  provider_stats: async () => {
    const run = await (await import("./expenses.server")).consolidateRecentMonths();
    return run.ok ? done : failed(run.code);
  },
  credit_stats: async () => {
    const run = await (await import("./overview.server")).consolidateRecentCredits();
    return run.ok ? done : failed(run.code);
  },
  // Locked off in the database until a real payment provider is connected: it can never be claimed.
  payment_capture: async () => {
    const run = await (await import("./income.server")).processAccountingCapture();
    return run.ok ? done : failed(run.code ?? "failed");
  },
};

export type DispatchLine = { key: ProcessKey; state: "ran" | "not_started"; result?: ProcessResult; code?: string };
/**
 * One call of the scheduler. Notes the call, then takes each process that is on and due and runs it, one
 * after another: a failure is recorded for that process and the next one still runs. However many runs
 * were missed, each process runs once. The answer carries no figure.
 */
export async function runDueProcesses(runners: Record<ProcessKey, () => Promise<Outcome>> = RUNNERS): Promise<DispatchLine[]> {
  const db = await service();
  const tick = await db.rpc("accounting_process_tick");
  if (tick.error) throw new Error("unavailable");
  const lines: DispatchLine[] = [];
  for (const key of PROCESS_KEYS) {
    const claim = await db.rpc("accounting_process_claim", { p_key: key });
    const c = object(claim.data);
    const token = text(c["token"]);
    if (claim.error || c["ok"] !== true || !token) {
      lines.push({ key, state: "not_started", code: claim.error ? "unavailable" : text(c["error"]) ?? "unavailable" });
      continue;
    }
    let outcome: Outcome;
    try {
      outcome = await runners[key]();
    } catch (err) {
      console.error(`Accounting process "${key}" could not be completed.`, err instanceof Error ? err.message : err);
      outcome = failed("exception");
    }
    const finish = await db.rpc("accounting_process_finish", { p_key: key, p_token: token, p_result: outcome.result, p_code: outcome.code });
    if (finish.error) console.error(`Accounting process "${key}": the result could not be recorded.`);
    lines.push({ key, state: "ran", result: outcome.result, ...(outcome.code ? { code: outcome.code } : {}) });
  }
  return lines;
}
