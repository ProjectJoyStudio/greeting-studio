// Financial provider adapters (order 33.1). Read-only, written from each provider's public
// documentation; none was called while this was built. Every request is made only through
// sync.server.ts, which the database refuses while external synchronization is switched off.
//
// Sources (read 2026-12-19):
// - Runware Models API: https://runware.ai/docs/models-api/account-management
//   (task accountManagement, operations getDetails and getUsageActivity).
// - Runware Serverless: https://runware.ai/docs/serverless/api-usage
//   (GET /v1/credit-pool, GET /v1/usage/summary). Its credit is separate from the Models API balance.
// - DeepL: the existing deeplUsage() of the translation module (GET /v2/usage).
// - Replicate: no documented balance operation is used, so none is offered: the balance is
//   confirmed by hand and the expenses are calculated from the website's own records.
// - Cloudflare R2, Backblaze B2: no billing operation is used; the adapter reports what the
//   website itself recorded as stored. Invoices are entered by hand.
import { unavailable, type AdapterResult, type AdapterUnavailable, type BalanceInfo, type ExpenseInfo, type FinanceAdapter, type PlanInfo, type UsageInfo } from "./adapters.server";

const now = () => new Date().toISOString();
const TIMEOUT_MS = 15_000;
const DAY_MS = 86_400_000;
/** A provider number, or null. Missing or malformed is never 0. */
const number = (v: unknown): number | null => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string" || v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const object = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const dayStart = (date: string): string | null => (/^\d{4}-\d{2}-\d{2}$/.test(date) ? `${date}T00:00:00.000Z` : null);
const nextDay = (iso: string) => new Date(Date.parse(iso) + DAY_MS).toISOString();

// ---- Runware Models API ----
function runwareFailure(err: unknown): AdapterUnavailable {
  const code = (err as { code?: unknown } | null)?.code;
  return unavailable(code === "missing_token" || code === "invalid_token" ? "not_configured" : "provider_error");
}
async function runwareAccount(task: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  // The website's existing Runware connection and key; no new credential.
  const { runwareTasks } = await import("@/lib/runware/runware.server");
  const rows = await runwareTasks([{ taskType: "accountManagement", taskUUID: crypto.randomUUID(), ...task }]);
  return object(rows[0]);
}
const runwareModels: FinanceAdapter = {
  key: "runware-models",
  label: "Runware Models API",
  providerKeys: ["runware"],
  async balance(): Promise<AdapterResult<BalanceInfo>> {
    try {
      const row = await runwareAccount({ operation: "getDetails" });
      const amount = number(row?.["balance"]);
      if (amount === null) return unavailable("provider_error");
      const usage = object(row?.["usage"]);
      // Runware funds and bills this balance in US dollars.
      return {
        available: true, at: now(), amount, currency: "USD",
        details: {
          today: number(object(usage?.["today"])?.["credits"]),
          last7Days: number(object(usage?.["last7Days"])?.["credits"]),
          last30Days: number(object(usage?.["last30Days"])?.["credits"]),
        },
      };
    } catch (err) {
      return runwareFailure(err);
    }
  },
  /** Spend per UTC day. The documented window is at most 30 days, both dates inclusive. */
  async expenses(_account, period): Promise<AdapterResult<ExpenseInfo>> {
    try {
      const last = new Date(Date.parse(period.to) - 1).toISOString().slice(0, 10);
      const row = await runwareAccount({
        operation: "getUsageActivity", startDate: period.from.slice(0, 10), endDate: last, groupBy: ["date"], timezone: "UTC",
      });
      const series = object(object(row?.["usage"])?.["timeseries"]);
      const total = number(object(series?.["meta"])?.["totalSpend"]);
      if (total === null || !Array.isArray(series?.["data"])) return unavailable("provider_error");
      const days: NonNullable<ExpenseInfo["days"]> = [];
      for (const item of series["data"] as unknown[]) {
        const from = dayStart(String(object(item)?.["date"] ?? ""));
        const amount = number(object(item)?.["spend"]);
        if (from && amount !== null) days.push({ from, to: nextDay(from), amount });
      }
      return { available: true, at: now(), from: period.from, to: period.to, amount: total, currency: "USD", days };
    } catch (err) {
      return runwareFailure(err);
    }
  },
};

// ---- Runware Serverless: its own prepaid credit pool ----
const SERVERLESS_API = "https://api.serverless.runware.ai/v1";
async function serverless(path: string): Promise<{ status: number; body: Record<string, unknown> | null } | AdapterUnavailable> {
  const key = process.env["RUNWARE_API_KEY"];
  if (!key) return unavailable("not_configured");
  try {
    const res = await fetch(`${SERVERLESS_API}${path}`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    // 401/403: the key has no Serverless access. 404 on the credit pool: Serverless billing is
    // not active for the organization — the documentation says this is NOT a zero balance.
    if (res.status === 401 || res.status === 403 || res.status === 404) return unavailable("not_configured");
    if (!res.ok) return unavailable("provider_error");
    return { status: res.status, body: object(await res.json().catch(() => null)) };
  } catch {
    return unavailable("provider_error");
  }
}
const money = (v: unknown): { amount: number; currency: string } | null => {
  const o = object(v);
  const amount = number(o?.["amount"]);
  const currency = typeof o?.["currency"] === "string" ? o["currency"] : null;
  return amount !== null && currency && /^[A-Z]{3}$/.test(currency) ? { amount, currency } : null;
};
const runwareServerless: FinanceAdapter = {
  key: "runware-serverless",
  label: "Runware Serverless",
  providerKeys: ["runware"],
  /** The credit left to spend (total minus held). Held credit is reserved for running capacity and is reported next to it. */
  async balance(): Promise<AdapterResult<BalanceInfo>> {
    const answer = await serverless("/credit-pool");
    if ("available" in answer) return answer;
    const body = answer.body;
    const left = money(body?.["availableBalance"]);
    // An organization invoiced afterwards ("arrears") has no prepaid balance: nothing to report.
    if (!left) return unavailable(body?.["collectionMode"] === "arrears" ? "not_supported" : "provider_error");
    const observed = typeof body?.["observedAt"] === "string" && Number.isFinite(Date.parse(body["observedAt"])) ? body["observedAt"] : now();
    return {
      available: true, at: observed, amount: left.amount, currency: left.currency,
      details: {
        held: money(body?.["heldCredit"])?.amount ?? null, total: money(body?.["totalBalance"])?.amount ?? null,
        status: typeof body?.["status"] === "string" ? body["status"] : null,
        collectionMode: typeof body?.["collectionMode"] === "string" ? body["collectionMode"] : null,
      },
    };
  },
  /** Pay-as-you-go GPU spend per UTC day. The provider calls it a provisional accrual until it settles. */
  async expenses(_account, period): Promise<AdapterResult<ExpenseInfo>> {
    const query = new URLSearchParams({ from: period.from, to: period.to, groupBy: "day", timezone: "UTC" });
    const answer = await serverless(`/usage/summary?${query.toString()}`);
    if ("available" in answer) return answer;
    const total = money(object(answer.body?.["total"])?.["paygSpend"]);
    if (!total) return unavailable("provider_error");
    const days: NonNullable<ExpenseInfo["days"]> = [];
    for (const bucket of Array.isArray(answer.body?.["buckets"]) ? (answer.body["buckets"] as unknown[]) : []) {
      const from = dayStart(String(object(bucket)?.["day"] ?? ""));
      const spend = money(object(bucket)?.["paygSpend"]);
      if (from && spend && spend.currency === total.currency) days.push({ from, to: nextDay(from), amount: spend.amount });
    }
    return { available: true, at: now(), from: period.from, to: period.to, amount: total.amount, currency: total.currency, days };
  },
};

// ---- DeepL: the character quota of the account, through the existing translation module ----
const deepl: FinanceAdapter = {
  key: "deepl",
  label: "DeepL",
  providerKeys: ["deepl"],
  async plan(): Promise<AdapterResult<PlanInfo>> {
    try {
      const { deeplUsage } = await import("@/lib/translation/deepl.server");
      const usage = await deeplUsage();
      // DeepL reports no limit for this account: there is no quota to show.
      if (!usage) return unavailable("not_supported");
      return { available: true, at: now(), kind: "quota", quotaTotal: usage.limit, quotaUsed: usage.used, unit: "characters" };
    } catch (err) {
      return unavailable((err as { code?: unknown } | null)?.code === "not_configured" ? "not_configured" : "provider_error");
    }
  },
};

// ---- Replicate: manual balance confirmation, expenses calculated from the website's records ----
const replicate: FinanceAdapter = { key: "replicate", label: "Replicate", providerKeys: ["replicate"] };

// ---- Storage providers: what the website recorded as stored. Invoices are entered by hand. ----
function storage(key: string, label: string, providerKeys: string[], placement: "r2" | "b2"): FinanceAdapter {
  return {
    key, label, providerKeys,
    async records(): Promise<AdapterResult<UsageInfo>> {
      try {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data, error } = await (supabaseAdmin as any).rpc("provider_finance_storage_usage", { p_provider: placement });
        const files = number(object(data)?.["files"]);
        if (error || files === null) return unavailable("provider_error");
        // No stored file is a real count of 0 files; the size of nothing is not stated.
        return { available: true, at: now(), files, bytes: number(object(data)?.["bytes"]) };
      } catch {
        return unavailable("provider_error");
      }
    },
  };
}

/** Registered adapters. A new provider is one more entry here. */
export const FINANCE_ADAPTERS: readonly FinanceAdapter[] = [
  runwareModels,
  runwareServerless,
  deepl,
  replicate,
  storage("cloudflare-r2", "Cloudflare R2", ["cloudflare-r2", "cloudflare", "r2"], "r2"),
  storage("backblaze-b2", "Backblaze B2", ["backblaze-b2", "backblaze", "b2"], "b2"),
];
