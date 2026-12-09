// ---------------------------------------------------------------------------
// The routing layer used by the running product.
//
// It answers one question for every NEW generation request: which engines may
// serve this function, and in which order. Jobs that are already running are
// never touched by a change here.
// ---------------------------------------------------------------------------

import { customDef, functionsWith, generatorsWith, servedFunctions, type CustomGeneratorRecord } from "./custom";
import { findGenerator, type GeneratorDef } from "./registry";
import {
  defaultGeneratorSettings,
  dispatchPool,
  generatorInService,
  usableCapacity,
  type GeneratorControlSettings,
} from "./settings";

import { healthSignal, jobKeyOf } from "./failover";
import { activeJob } from "@/lib/generation-queue/context.server";

export { attemptJobKey, jobKeyOf, mayFailover, submissionEvidence } from "./failover";

/** Generators and provider accounts that currently take no new job (health restrictions). */
interface Health { models: string[]; providers: string[] }
const NO_HEALTH: Health = { models: [], providers: [] };
type Snapshot = { settings: GeneratorControlSettings; custom: CustomGeneratorRecord[]; health: Health };

/**
 * Active health restrictions (generator_restrictions). Used only to prefer
 * healthy generators when choosing; the database refuses a place on a
 * restricted generator by itself, so an unreadable list never lets a job in.
 */
async function readHealth(previous: Health): Promise<Health> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("generator_restrictions").select("scope, target, expires_at").is("lifted_at", null);
    if (error) return previous;
    const live = (data ?? []).filter((r) => !r.expires_at || Date.parse(r.expires_at) > Date.now());
    return {
      models: live.filter((r) => r.scope === "model").map((r) => r.target),
      providers: live.filter((r) => r.scope === "provider").map((r) => r.target),
    };
  } catch {
    return previous;
  }
}

/** True while a health restriction keeps this generator from taking new jobs. */
function restricted(key: string, snap: Snapshot): boolean {
  if (snap.health.models.includes(key)) return true;
  if (!snap.health.providers.length) return false;
  const provider = generatorsWith(snap.custom).find((g) => g.key === key)?.provider;
  return provider !== undefined && snap.health.providers.includes(provider);
}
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
    const value = { settings: await readGeneratorSettings(), custom, health: await readHealth(cache?.value.health ?? NO_HEALTH) };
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
    return { settings: defaultGeneratorSettings(), custom: [], health: NO_HEALTH };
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
  const { custom, settings } = await snapshot();
  // An archived or removed model takes no new job, whatever its own switch says.
  return custom.filter((r) =>
    r.active && !r.removed && !settings.generators[r.key]?.archived && !settings.generators[r.key]?.removed &&
    servedFunctions(r).includes(functionId));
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
// Three durable states, all in the database so every server instance agrees:
//   waiting    — a ticket in generator_queue_tickets (first come, first served);
//   submitting — a renewed lease in generator_capacity_leases while the request
//                to the provider is running;
//   accepted   — the product's own job record (live_card_animations,
//                pvg_videos), counted by its state until it is finished.

type ServiceDb = {
  rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
};

async function serviceDb(): Promise<ServiceDb> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as ServiceDb;
}

/**
 * Places used for a generator whose limit the owner has not set. An unknown
 * limit is not an unlimited one: until a real number is saved in Generators,
 * at most this many jobs run on the model at once and the rest wait in line.
 */
export const UNSET_CAPACITY_LIMIT = 2;

interface Limits {
  provider: string;
  providerKeys: string[];
  /** Usable places: maximum concurrent jobs minus the reserved spare slots. */
  keyLimit: number;
  providerLimit: number | null;
}

function limitsOf(key: string, snap: Snapshot): Limits | null {
  const all = generatorsWith(snap.custom);
  const gen = all.find((g) => g.key === key);
  if (!gen) return null;
  const providerParallel = snap.settings.providers[gen.provider]?.parallel;
  return {
    provider: gen.provider,
    providerKeys: all.filter((g) => g.provider === gen.provider).map((g) => g.key),
    // "Auto" means the real limit is unknown — never unlimited.
    keyLimit: usableCapacity(snap.settings.generators[key]) ?? UNSET_CAPACITY_LIMIT,
    providerLimit: typeof providerParallel === "number" && providerParallel > 0 ? providerParallel : null,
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

export type BusyReason = "paused" | "full" | "provider_full";

/** Why a generator cannot take one more job right now, or null when it can. */
export function busyReason(
  key: string,
  limits: Limits | null,
  load: Record<string, GeneratorLoad>,
): BusyReason | null {
  if (load[key]?.pausedUntil) return "paused";
  if (!limits) return null;
  if ((load[key]?.active ?? 0) >= limits.keyLimit) return "full";
  if (limits.providerLimit !== null) {
    const used = limits.providerKeys.reduce((sum, k) => sum + (load[k]?.active ?? 0), 0);
    if (used >= limits.providerLimit) return "provider_full";
  }
  return null;
}

export interface GeneratorOccupancy {
  busy: Record<string, BusyReason>;
  /** Places taken right now, as recorded by the site itself. */
  active: Record<string, number>;
  /** Jobs waiting for a place. */
  waiting: Record<string, number>;
}

/** Occupancy of every generator, for the administrator's page. Never guessed. */
export async function generatorStatuses(): Promise<GeneratorOccupancy> {
  const snap = await snapshot();
  const keys = generatorsWith(snap.custom).map((g) => g.key);
  const load = await generatorLoad(keys);
  const db = await serviceDb();
  const depth = await db.rpc("generator_queue_depth", { p_keys: keys });
  if (depth.error) throw new Error("Generator queue could not be read.");
  const result: GeneratorOccupancy = { busy: {}, active: {}, waiting: {} };
  for (const key of keys) {
    const reason = busyReason(key, limitsOf(key, snap), load);
    if (reason) result.busy[key] = reason;
    result.active[key] = load[key]?.active ?? 0;
  }
  for (const row of (depth.data ?? []) as Array<{ generator_key: string; waiting: number }>) {
    result.waiting[row.generator_key] = Number(row.waiting) || 0;
  }
  return result;
}

/**
 * Orders one function's pool for ONE new job: generators with a free usable
 * place first, the least occupied of them leading and the administrator's
 * priority deciding ties. So the primary takes the first job, an idle reserve
 * takes the next one instead of piling work on the primary, and the primary
 * is preferred again whenever the pool is evenly loaded.
 */
async function byFreeCapacity(members: string[], snap: Snapshot): Promise<string[]> {
  // A generator under a health restriction is asked last: a new job goes to a
  // healthy member of the pool, and waits in line only when there is none.
  const pool = [...members.filter((key) => !restricted(key, snap)), ...members.filter((key) => restricted(key, snap))];
  if (pool.length < 2) return pool;
  try {
    const keys = [...new Set(pool.flatMap((key) => limitsOf(key, snap)?.providerKeys ?? [key]))];
    const load = await generatorLoad(keys);
    const free = pool.filter((key) => !restricted(key, snap) && busyReason(key, limitsOf(key, snap), load) === null);
    // Everything is busy: the job waits its turn at the preferred generator.
    if (!free.length) return pool;
    const ranked = free
      .map((key, index) => ({ key, index, active: load[key]?.active ?? 0 }))
      .sort((a, b) => a.active - b.active || a.index - b.index)
      .map((item) => item.key);
    return [...ranked, ...pool.filter((key) => !free.includes(key))];
  } catch (err) {
    // The choice falls back to priority; the place itself is still claimed
    // through the shared records, which refuse the job if they are unreachable.
    console.error("Generator occupancy is unavailable; the pool is used in priority order.", err);
    return pool;
  }
}

function poolFor(functionId: string, available: string[], snap: Snapshot) {
  const { settings, custom } = snap;
  const fn = functionsWith(custom).find((f) => f.id === functionId);
  if (!fn) return null;
  const config = settings.functions[functionId] ?? {
    primary: fn.defaultPrimary,
    backup: fn.defaultBackup,
    autoFailover: fn.defaultAutoFailover,
    loadDistribution: false,
    additional: [],
    participating: [],
  };
  const pool = dispatchPool(config, settings.generators).filter((key) => available.includes(key));
  // The failure reserve of earlier settings keeps its own meaning: it is used
  // only after a confirmed failure and never shares ordinary load.
  const backup =
    config.autoFailover && config.backup && available.includes(config.backup) &&
    generatorInService(settings.generators[config.backup])
      ? config.backup
      : null;
  return { pool, backup, autoFailover: config.autoFailover };
}

/**
 * Ordered engine keys for ONE new job of one function.
 *
 *  • only the primary and the reserves ticked "participates in load
 *    distribution" for THIS function are considered, and only while their
 *    model is switched on and neither archived nor removed;
 *  • the first key is where the job goes: the least occupied generator with a
 *    free usable place, the primary winning ties;
 *  • the rest of the pool and the failure reserve follow ONLY when automatic
 *    failover is on, for a confirmed failure before the job was accepted. An
 *    unticked reserve is never used, not even then.
 *
 * The saved configuration is the source of truth: an engine outside it is
 * NEVER used implicitly. An empty list means "nothing may serve this job".
 */
export async function generatorOrder(functionId: string, available: string[]): Promise<string[]> {
  const snap = await snapshot();
  const route = poolFor(functionId, available, snap);
  if (!route) return [];
  const pool = await byFreeCapacity(route.pool, snap);
  const chosen = pool[0];
  if (!chosen) return route.backup ? [route.backup] : [];
  // After a confirmed refusal only a healthy generator is tried next.
  const healthy = (key: string) => !restricted(key, snap);
  return [...new Set([
    chosen,
    ...(route.autoFailover ? pool.slice(1).filter(healthy) : []),
    ...(route.backup && healthy(route.backup) ? [route.backup] : []),
  ])];
}

/**
 * The first generator of the function in the administrator's priority order.
 * Stable within one job — callers that ask more than once must get the same
 * answer — so occupancy is deliberately not considered here. Only a health
 * restriction moves the choice to the next pool member.
 */
export async function primaryGenerator(
  functionId: string,
  available: string[],
): Promise<string | null> {
  const snap = await snapshot();
  const route = poolFor(functionId, available, snap);
  // A restricted generator is passed over while a healthy pool member exists.
  return route?.pool.find((key) => !restricted(key, snap)) ?? route?.pool[0] ?? route?.backup ?? null;
}

// --- the queue and the places ----------------------------------------------

/** Raised before anything was sent to a provider: no place could be taken. */
export class GeneratorBusyError extends Error {
  readonly code: string = "generator_busy";
  /** Evidence for payment logic: the provider was never contacted. */
  readonly notSent = true;
  readonly definitelyRejected: boolean = true;
  constructor(key: string, message?: string) {
    super(message ?? `Generator "${key}" had no free capacity for this job.`);
    this.name = "GeneratorBusyError";
  }
}

/** The shared capacity records could not be reached; nothing was sent. */
export class GeneratorCapacityUnavailableError extends GeneratorBusyError {
  override readonly code = "capacity_unavailable";
  constructor(key: string) {
    super(key, `Capacity of "${key}" could not be coordinated; the job was not sent.`);
    this.name = "GeneratorCapacityUnavailableError";
  }
}

/** The same job already holds a place or is already waiting; nothing was sent. */
export class GeneratorJobInProgressError extends GeneratorBusyError {
  override readonly code = "job_in_progress";
  // Not sent by THIS call, but the job is being handled elsewhere: payment
  // logic must hold the attempt instead of treating it as refused.
  override readonly definitelyRejected = false;
  readonly attemptOutcome = "uncertain";
  constructor(key: string) {
    super(key, "This job is already being handled by a generator.");
    this.name = "GeneratorJobInProgressError";
  }
}

/** The durable checkpoint before the provider request could not be written; nothing was sent. */
export class GeneratorCheckpointError extends GeneratorBusyError {
  override readonly code = "checkpoint_failed";
  constructor(key: string) {
    super(key, `The submission to "${key}" could not be recorded; the job was not sent.`);
    this.name = "GeneratorCheckpointError";
  }
}

/** The job stays in the durable queue; nothing was sent. A dispatcher resumes it. */
export class GeneratorQueuedError extends GeneratorBusyError {
  override readonly code = "generator_queued";
  readonly queued = true;
  constructor(key: string) {
    super(key, "All permitted generators are busy; the job is waiting in the queue.");
    this.name = "GeneratorQueuedError";
  }
}

const CLAIM_WAIT_MS = 60_000;
const CLAIM_POLL_MS = 2_000;
/** A place lives this long without a renewal — the bound for a crashed worker. */
const LEASE_SECONDS = 180;
/** Renewed often, so several renewals must fail in a row before a place lapses. */
const RENEW_MS = 30_000;
const PAUSE_SECONDS = 60;

/** True for an answer in which the provider itself reports too many requests. */
export function isRateLimited(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { status?: unknown; httpStatus?: unknown; code?: unknown; message?: unknown };
  if (e.status === 429 || e.httpStatus === 429) return true;
  if (e.code === "rate_limited" || e.code === 429) return true;
  return typeof e.message === "string" && /\b429\b|rate.?limit|too many requests/i.test(e.message);
}

/** The pause the provider asked for, when its answer carried one. */
function retryAfterSeconds(err: unknown): number {
  const e = (err ?? {}) as { retryAfter?: unknown; retryAfterSeconds?: unknown; retry_after?: unknown };
  const value = Number(e.retryAfterSeconds ?? e.retryAfter ?? e.retry_after);
  return Number.isFinite(value) && value > 0 ? Math.min(900, Math.ceil(value)) : PAUSE_SECONDS;
}

export interface SlotOptions {
  /** Function the job belongs to; recorded with the place. */
  functionId: string;
  /**
   * Durable identity of the customer job (jobKeyOf / attemptJobKey). While one
   * place or one waiting ticket carries it, no second one is handed out for
   * the same job — so one job is never run by two generators at once.
   */
  jobKey: string;
  /** How long this request itself waits for a place. Default: one minute. */
  waitMs?: number;
  /**
   * Set by products whose job record survives the request: when no place frees
   * up in time, the job keeps its turn in the queue for this many seconds and
   * GeneratorQueuedError is raised so a background dispatcher can resume it.
   */
  holdSeconds?: number;
}

/**
 * Runs one provider request inside a place of the generator.
 *
 * Every request is coordinated: it joins the first-come-first-served queue of
 * the generator and receives the place only when it is the oldest attended job
 * and capacity is free. The place is renewed while the request runs and
 * released when it ends; if this server stops, it frees itself after a few
 * minutes — unless the product's own job record shows the job as submitted,
 * which keeps the capacity occupied on its own.
 *
 * Nothing is ever sent without the place: if the shared records cannot be
 * reached, or no place frees up in time, the job is refused (or left in the
 * durable queue) before the provider is contacted.
 */
export async function withGeneratorSlot<T>(
  key: string,
  run: () => Promise<T>,
  options: SlotOptions,
): Promise<T> {
  const snap = await snapshot();
  const limits = limitsOf(key, snap);
  // A request made on behalf of a queued job carries that job's identity, so
  // the job can never hold two places. Only the job's own function waits
  // durably; its helper steps (a translation, say) wait within the run.
  const job = activeJob();
  const own = Boolean(job && job.functionId === options.functionId);
  // A job whose waiting limit passed before any generator took it sends
  // nothing any more — neither its own request nor a helper step.
  if (job?.expired) {
    job.onExpiredRefusal?.();
    throw new GeneratorBusyError(key, "The waiting time of this job has ended; nothing was sent.");
  }
  if (job) {
    options = {
      ...options,
      jobKey: jobKeyOf(options.functionId, job.jobId),
      ...(own ? { waitMs: job.waitMs } : {}),
    };
    if (own) {
      const { holdSeconds: _unused, ...rest } = options;
      void _unused;
      options = job.holdSeconds ? { ...rest, holdSeconds: job.holdSeconds } : rest;
    }
  }
  // A generator the saved configuration does not know cannot be coordinated.
  if (!limits || !options.jobKey) throw new GeneratorCapacityUnavailableError(key);
  const waitMs = Math.max(0, options.waitMs ?? CLAIM_WAIT_MS);
  let db: ServiceDb;
  let lease: string | null = null;
  let ticket: string | null = null;
  let held = false;
  try {
    db = await serviceDb();
    const started = Date.now();
    for (;;) {
      const { data, error } = await db.rpc("generator_queue_claim", {
        p_key: key,
        p_provider: limits.provider,
        p_provider_keys: limits.providerKeys,
        p_key_limit: limits.keyLimit,
        p_provider_limit: limits.providerLimit,
        p_function: options.functionId,
        p_job_key: options.jobKey,
        p_ticket: ticket,
        p_ttl_seconds: LEASE_SECONDS,
      });
      if (error || !data || typeof data !== "object") throw new GeneratorCapacityUnavailableError(key);
      const answer = data as { state?: string; lease?: string; ticket?: string };
      if (answer.state === "granted" && typeof answer.lease === "string") { lease = answer.lease; ticket = null; break; }
      if (answer.state === "duplicate") throw new GeneratorJobInProgressError(key);
      if (answer.state !== "waiting" || typeof answer.ticket !== "string") throw new GeneratorCapacityUnavailableError(key);
      ticket = answer.ticket;
      if (Date.now() - started >= waitMs) {
        if (options.holdSeconds) {
          const kept = await db.rpc("hold_generator_queue_ticket", { p_ticket: ticket, p_seconds: options.holdSeconds });
          if (!kept.error && kept.data === true) { held = true; throw new GeneratorQueuedError(key); }
        }
        throw new GeneratorBusyError(key);
      }
      await new Promise((resolve) => setTimeout(resolve, Math.min(CLAIM_POLL_MS, Math.max(250, waitMs))));
    }
  } catch (err) {
    if (ticket && !held) {
      try { await (await serviceDb()).rpc("leave_generator_queue", { p_ticket: ticket }); }
      catch { /* an unseen ticket drops out of the queue on its own */ }
    }
    if (err instanceof GeneratorBusyError) throw err;
    console.error(`Capacity of "${key}" could not be coordinated; the job was not sent.`, err);
    throw new GeneratorCapacityUnavailableError(key);
  }
  const heldLease = lease;
  const store = db;
  const renewal = setInterval(() => {
    void store.rpc("renew_generator_capacity", { p_lease: heldLease, p_ttl_seconds: LEASE_SECONDS })
      .then(undefined, () => { /* the next renewal tries again */ });
  }, RENEW_MS);

  try {
    if (job && own) {
      // The job record shows "submitting" before anything leaves the server.
      try { await job.onContact(key); }
      catch { throw new GeneratorCheckpointError(key); }
    }
    const result = await run();
    await noteOutcome(store, key, limits.provider, options, null);
    return result;
  } catch (err) {
    await noteOutcome(store, key, limits.provider, options, err);
    if (isRateLimited(err)) {
      try {
        await store.rpc("note_generator_cooldown", {
          p_key: key, p_seconds: retryAfterSeconds(err), p_reason: "rate_limited",
        });
      } catch { /* the pause is advisory */ }
    }
    throw err;
  } finally {
    clearInterval(renewal);
    // Releasing twice is harmless; a missed release ends with the lease.
    try { await store.rpc("release_generator_capacity", { p_lease: heldLease }); }
    catch { /* the lease expires on its own */ }
  }
}

/**
 * Records what this provider request says about the generator's health: a
 * success clears its failure streak, a substantiated failure (failover.ts
 * healthSignal) adds to it. Never changes the job's own outcome.
 */
async function noteOutcome(store: ServiceDb, key: string, provider: string, options: SlotOptions, err: unknown): Promise<void> {
  const signal = err === null ? null : healthSignal(err);
  if (err !== null && !signal) return;
  try {
    const { data } = await store.rpc("note_generator_outcome", {
      p_key: key, p_provider: provider, p_function: options.functionId, p_job_key: options.jobKey,
      p_kind: signal ? signal.kind : "success", p_scope: signal ? signal.scope : null, p_detail: signal ? signal.detail : null,
    });
    // A new restriction applies to the very next choice on this server too.
    if ((data as { restricted?: unknown } | null)?.restricted === true) cache = null;
  } catch { /* monitoring never fails a job */ }
}

/** Confirms that these queued jobs are still attended to, so they keep their turn. */
export async function touchQueuedJobs(jobKeys: string[]): Promise<void> {
  if (!jobKeys.length) return;
  const { error } = await (await serviceDb()).rpc("touch_generator_queue_jobs", { p_job_keys: jobKeys });
  if (error) throw new Error("The generator queue could not be refreshed.");
}

/** A job that stops waiting (finished, refused, expired) gives its turn back. */
export async function leaveGeneratorQueue(jobKey: string): Promise<void> {
  try { await (await serviceDb()).rpc("leave_generator_queue_job", { p_job_key: jobKey }); }
  catch { /* the ticket lapses at its deadline */ }
}

/** Removes places and tickets that no longer belong to a live job. Safe to repeat. */
export async function reconcileGeneratorCapacity(): Promise<void> {
  const { error } = await (await serviceDb()).rpc("reconcile_generator_capacity", {});
  if (error) throw new Error("Generator capacity could not be reconciled.");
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
