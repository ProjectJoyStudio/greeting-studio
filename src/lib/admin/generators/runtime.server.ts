// ---------------------------------------------------------------------------
// The routing layer used by the running product.
//
// It answers one question for every NEW generation request: which engines may
// serve this function, and in which order. Jobs that are already running are
// never touched by a change here.
// ---------------------------------------------------------------------------

import { customDef, functionsWith, generatorsWith, servedFunctions, type CustomGeneratorRecord } from "./custom";
import { findGenerator, type GeneratorDef } from "./registry";
import { defaultGeneratorSettings, poolOf, type GeneratorControlSettings } from "./settings";

type Snapshot = { settings: GeneratorControlSettings; custom: CustomGeneratorRecord[] };
let cache: { at: number; value: Snapshot } | null = null;
// Kept short so an administrator change reaches every server instance quickly.
const TTL_MS = 3_000;

/** Current settings, cached briefly so hot paths stay fast. */
async function snapshot(): Promise<Snapshot> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  try {
    const [{ readGeneratorSettings }, { readCustomGenerators }] = await Promise.all([
      import("./settings.server"),
      import("./custom.server"),
    ]);
    const custom = await readCustomGenerators();
    const value = { settings: await readGeneratorSettings(), custom };
    cache = { at: Date.now(), value };
    return value;
  } catch (err) {
    // The administrator's last known choice outranks the code defaults: a
    // short storage hiccup must not quietly route a job to another model.
    if (cache) {
      console.error("Generator settings could not be refreshed; keeping the last saved configuration.", err);
      return cache.value;
    }
    console.error("Generator settings could not be read; using defaults for this job.", err);
    return { settings: defaultGeneratorSettings(), custom: [] };
  }
}

export async function generatorSettings(): Promise<GeneratorControlSettings> {
  return (await snapshot()).settings;
}

/**
 * Administrator-added models that may serve NEW jobs of one function right
 * now: activated, assigned to it and runnable by an existing adapter.
 */
export async function customGeneratorsFor(functionId: string): Promise<CustomGeneratorRecord[]> {
  const { custom } = await snapshot();
  return custom.filter((r) => r.active && servedFunctions(r).includes(functionId));
}

/** One added model by key — also for a job that started before it was switched off. */
export async function customGenerator(key: string): Promise<CustomGeneratorRecord | null> {
  if (!key.startsWith("cx_")) return null;
  return (await snapshot()).custom.find((r) => r.key === key) ?? null;
}

/** Built-in or added engine behind one key. */
export async function resolveGenerator(key: string): Promise<GeneratorDef | undefined> {
  const builtIn = findGenerator(key);
  if (builtIn) return builtIn;
  const added = await customGenerator(key);
  return added ? customDef(added) : undefined;
}

/** Drops the cache so an administrator change applies to the very next job. */
export function invalidateGeneratorSettings(): void {
  cache = null;
}

// --- shared capacity -------------------------------------------------------
//
// Occupancy lives in the database (generator_capacity_leases plus the provider
// jobs still running in the existing job records), so every server instance
// sees the same numbers and a restart never leaves a place taken for longer
// than its lease.

type ServiceDb = {
  rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
};

async function serviceDb(): Promise<ServiceDb> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as ServiceDb;
}

const numeric = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;

interface Limits {
  provider: string;
  providerKeys: string[];
  keyLimit: number | null;
  providerLimit: number | null;
}

function limitsOf(key: string, snap: Snapshot): Limits | null {
  const all = generatorsWith(snap.custom);
  const gen = all.find((g) => g.key === key);
  if (!gen) return null;
  return {
    provider: gen.provider,
    providerKeys: all.filter((g) => g.provider === gen.provider).map((g) => g.key),
    keyLimit: numeric(snap.settings.generators[key]?.parallel),
    providerLimit: numeric(snap.settings.providers[gen.provider]?.parallel),
  };
}

export interface GeneratorLoad {
  /** Jobs the generator holds right now, on every server instance. */
  active: number;
  /** Set while the provider itself asked to slow down. */
  pausedUntil: string | null;
}

/** Shared occupancy of the given generators. Throws when it cannot be read. */
export async function generatorLoad(keys: string[]): Promise<Record<string, GeneratorLoad>> {
  const db = await serviceDb();
  const { data, error } = await db.rpc("generator_capacity_usage", { p_keys: keys });
  if (error) throw new Error("Generator occupancy could not be read.");
  const load: Record<string, GeneratorLoad> = {};
  for (const row of (data ?? []) as Array<{ generator_key: string; active: number; busy_until: string | null }>) {
    load[row.generator_key] = { active: Number(row.active) || 0, pausedUntil: row.busy_until };
  }
  return load;
}

/** Why a generator cannot take one more job right now, or null when it can. */
export function busyReason(
  key: string,
  limits: Limits | null,
  load: Record<string, GeneratorLoad>,
): "paused" | "full" | "provider_full" | null {
  if (load[key]?.pausedUntil) return "paused";
  if (!limits) return null;
  if (limits.keyLimit !== null && (load[key]?.active ?? 0) >= limits.keyLimit) return "full";
  if (limits.providerLimit !== null) {
    const used = limits.providerKeys.reduce((sum, k) => sum + (load[k]?.active ?? 0), 0);
    if (used >= limits.providerLimit) return "provider_full";
  }
  return null;
}

/** Occupancy status of every generator, for the administrator's cards. */
export async function generatorStatuses(): Promise<Record<string, "paused" | "full" | "provider_full">> {
  const snap = await snapshot();
  const keys = generatorsWith(snap.custom).map((g) => g.key);
  const load = await generatorLoad(keys);
  const result: Record<string, "paused" | "full" | "provider_full"> = {};
  for (const key of keys) {
    const reason = busyReason(key, limitsOf(key, snap), load);
    if (reason) result[key] = reason;
  }
  return result;
}

/**
 * The enabled generators of one function's pool, the one with free capacity
 * and the highest priority first. A single-generator pool needs no lookup.
 */
async function byFreeCapacity(pool: string[], snap: Snapshot): Promise<string[]> {
  if (pool.length < 2) return pool;
  try {
    const keys = [...new Set(pool.flatMap((key) => limitsOf(key, snap)?.providerKeys ?? [key]))];
    const load = await generatorLoad(keys);
    const free = pool.find((key) => busyReason(key, limitsOf(key, snap), load) === null);
    // Everything is busy: the job waits for the preferred generator.
    if (!free) return pool;
    return [free, ...pool.filter((key) => key !== free)];
  } catch (err) {
    console.error("Generator occupancy is unavailable; the preferred generator takes this job.", err);
    return pool;
  }
}

/**
 * Ordered engine keys for ONE new job of one function.
 *
 *  • disabled engines are skipped — nothing ever switches one on;
 *  • the pool is the primary followed by the additional generators in the
 *    administrator's priority order;
 *  • the job goes to the highest-priority pool member with free capacity, so
 *    the primary is preferred again as soon as it has room;
 *  • the rest of the pool and the backup follow ONLY when automatic failover
 *    is on, for a confirmed failure before the job was accepted.
 *
 * The saved configuration is the source of truth: an engine that is not part
 * of the active routing configuration is NEVER used implicitly. When no
 * configured engine can serve the job, the list is empty and the caller must
 * report that instead of trying something else.
 */
export async function generatorOrder(functionId: string, available: string[]): Promise<string[]> {
  const snap = await snapshot();
  const { settings, custom } = snap;
  const fn = functionsWith(custom).find((f) => f.id === functionId);
  if (!fn) return [];

  const config = settings.functions[functionId] ?? {
    primary: fn.defaultPrimary,
    backup: fn.defaultBackup,
    autoFailover: fn.defaultAutoFailover,
    loadDistribution: false,
    additional: [],
  };

  const usable = (key: string | null): key is string =>
    Boolean(key) && available.includes(key!) && settings.generators[key!]?.enabled !== false;

  const backup = config.autoFailover && usable(config.backup) ? config.backup : null;
  const pool = await byFreeCapacity(poolOf(config).filter((key) => usable(key)), snap);
  const chosen = pool[0];
  if (!chosen) return backup ? [backup] : [];
  return [...new Set([chosen, ...(config.autoFailover ? pool.slice(1) : []), ...(backup ? [backup] : [])])];
}

/** The engine an administrator chose as primary, when it is switched on. */
export async function primaryGenerator(
  functionId: string,
  available: string[],
): Promise<string | null> {
  const order = await generatorOrder(functionId, available);
  return order[0] ?? null;
}

// --- parallel job limits ---------------------------------------------------

/** Raised before anything was sent to a provider: the generator stayed full. */
export class GeneratorBusyError extends Error {
  readonly code = "generator_busy";
  constructor(key: string) {
    super(`Generator "${key}" had no free capacity for this job.`);
    this.name = "GeneratorBusyError";
  }
}

const CLAIM_WAIT_MS = 60_000;
const CLAIM_POLL_MS = 2_000;
const LEASE_SECONDS = 600;
const PAUSE_SECONDS = 60;

/** True for an answer in which the provider itself reports too many requests. */
export function isRateLimited(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { status?: unknown; httpStatus?: unknown; code?: unknown; message?: unknown };
  if (e.status === 429 || e.httpStatus === 429) return true;
  if (e.code === "rate_limited" || e.code === 429) return true;
  return typeof e.message === "string" && /\b429\b|rate.?limit|too many requests/i.test(e.message);
}

/**
 * Runs one request under the generator's own parallel limit and the shared
 * limit of its provider account. "Auto" on both means the provider's own
 * pacing is used and nothing is held back here. With a limit, the place is
 * taken atomically in the database; a job that finds no place waits, and is
 * refused — before anything is sent — if none frees up in time.
 */
export async function withGeneratorSlot<T>(key: string, run: () => Promise<T>): Promise<T> {
  const snap = await snapshot();
  const limits = limitsOf(key, snap);
  const limited = Boolean(limits && (limits.keyLimit !== null || limits.providerLimit !== null));
  let db: ServiceDb | null = null;
  let lease: string | null = null;

  if (limits && limited) {
    try {
      db = await serviceDb();
      const started = Date.now();
      for (;;) {
        const { data, error } = await db.rpc("claim_generator_capacity", {
          p_key: key,
          p_provider: limits.provider,
          p_provider_keys: limits.providerKeys,
          p_key_limit: limits.keyLimit,
          p_provider_limit: limits.providerLimit,
          p_ttl_seconds: LEASE_SECONDS,
        });
        if (error) throw new Error("capacity_unavailable");
        if (typeof data === "string") { lease = data; break; }
        if (Date.now() - started >= CLAIM_WAIT_MS) throw new GeneratorBusyError(key);
        await new Promise((resolve) => setTimeout(resolve, CLAIM_POLL_MS));
      }
    } catch (err) {
      if (err instanceof GeneratorBusyError) throw err;
      // A capacity-store outage must not stop paid work that is otherwise fine.
      console.error(`Capacity of "${key}" could not be reserved; the job runs without a reservation.`, err);
    }
  }

  try {
    return await run();
  } catch (err) {
    if (isRateLimited(err)) {
      try {
        await (db ?? (await serviceDb())).rpc("note_generator_cooldown", {
          p_key: key, p_seconds: PAUSE_SECONDS, p_reason: "rate_limited",
        });
      } catch { /* the pause is advisory */ }
    }
    throw err;
  } finally {
    if (lease && db) {
      try { await db.rpc("release_generator_capacity", { p_lease: lease }); }
      catch { /* the lease expires on its own */ }
    }
  }
}

/** True when the engine has room for one more job right now. */
export async function hasCapacity(key: string): Promise<boolean> {
  try {
    const snap = await snapshot();
    const limits = limitsOf(key, snap);
    return busyReason(key, limits, await generatorLoad(limits?.providerKeys ?? [key])) === null;
  } catch {
    return true;
  }
}
