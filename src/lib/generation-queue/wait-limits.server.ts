// Server-only access to the waiting limits in generator_queue_config.
import { isWaitLimitFunction, validWaitSeconds, waitLimitRows, type WaitLimitRow } from "./wait-limits";

type Db = {
  rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
  from: (table: string) => any;
};

async function db(): Promise<Db> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as Db;
}

/**
 * The waiting limit of one function, for products that keep their own job row
 * (Live Card animations, starting scenes). `fallback` — the product's
 * established duration — applies whenever the setting cannot be read.
 */
export async function waitSecondsFor(functionId: string, fallback: number): Promise<number> {
  try {
    const { data, error } = await (await db()).from("generator_queue_config").select("wait_seconds").eq("id", true).maybeSingle();
    if (error) return fallback;
    const map = (data as { wait_seconds?: Record<string, unknown> } | null)?.wait_seconds ?? {};
    return validWaitSeconds(map[functionId]) ?? fallback;
  } catch {
    return fallback;
  }
}

export async function readWaitLimits(): Promise<WaitLimitRow[]> {
  const { data, error } = await (await db()).from("generator_queue_config").select("wait_seconds").eq("id", true).maybeSingle();
  if (error || !data) throw new Error("wait_limits_unavailable");
  return waitLimitRows((data as { wait_seconds?: unknown }).wait_seconds);
}

/**
 * Stores one function's limit and its audit entry in one transaction. The
 * caller has already been confirmed to be a Super Admin. Jobs that are
 * already stored keep the deadline they were given.
 */
export async function saveWaitLimit(actor: string, functionId: string, seconds: number): Promise<WaitLimitRow[]> {
  const value = validWaitSeconds(seconds);
  if (!isWaitLimitFunction(functionId) || value === null) throw new Error("invalid_wait_limit");
  const { data, error } = await (await db()).rpc("set_generator_wait_seconds", {
    p_function: functionId, p_seconds: value, p_actor: actor,
  });
  if (error) throw new Error("wait_limits_unavailable");
  return waitLimitRows(data);
}
