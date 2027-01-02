import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { MUSIC_PRODUCTS } from "./dispatch";
import deploymentProfile from "../../../services/create-card-mp4/deployment-profile.json";
import { MUSIC_RUNTIME_FLAGS } from "./readiness";
import { MP4_RECOVERY_ACTIONS, RECOVERY_REASON_MAX, RECOVERY_REASON_MIN } from "./mp4-recovery";

const productInput = z.object({ product: z.enum(MUSIC_PRODUCTS) });
const limitsSchema = z.object({ music_batch: z.number().int().min(3).max(24), replicate_concurrency: z.number().int().min(1).max(16), runware_concurrency: z.number().int().min(1).max(16), mp4_concurrency: z.number().int().min(1).max(8), submissions_per_day: z.number().int().min(1).max(10000), provider_cost_cap_usd: z.number().positive().nullable() });
async function authorize(client: SupabaseClient<Database>, userId: string) {
  const results = await Promise.all([client.rpc("has_role", { _user_id: userId, _role: "admin" }), client.rpc("has_role", { _user_id: userId, _role: "super_admin" })]);
  if (!results.some(result => !result.error && result.data === true)) throw new Error("forbidden");
}
export const getProductMusicAdministration = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(d => productInput.parse(d)).handler(async ({ data, context }) => {
  await authorize(context.supabase, context.userId);
  const { musicDb, readMusicHistory, readMusicTariffs, musicRuntime } = await import("./operations.server");
  const { musicLimits } = await import("./queue.server");
  const db = await musicDb();
  const [history, tariffs, runtime, limits, signal, providers, mp4] = await Promise.all([
    readMusicHistory({ product: data.product }), readMusicTariffs(data.product), musicRuntime(), musicLimits(),
    db.from("music_queue_signal").select("*").eq("id", true).single(), db.from("music_provider_capacity").select("*"),
    data.product === "create_card" ? db.from("create_card_mp4_jobs").select("id,order_id,owner_user_id,status,error_code,next_attempt_at,provider_job_id,output_key,size_bytes,sha256,created_at,submitted_at,completed_at,delivered_at,provider_execution_ms,provider_delay_ms,cost_usd,retry_count,extra_retries,failure_history,input_snapshot,recheck_at,updated_at,lease_until").order("created_at", { ascending: false }).limit(100) : Promise.resolve({ data: [], error: null }),
  ]);
  if (signal.error || providers.error || mp4.error) throw new Error("music_administration_unavailable");
  const finance = await musicFinance(db, data.product);
  const statusRows = await db.from("music_generation_operations").select("status,refund_error").eq("product", data.product).limit(10000);
  if (statusRows.error) throw new Error("music_administration_unavailable");
  const queueCounts: Record<string, number> = {};
  for (const row of statusRows.data) { queueCounts[row.status] = (queueCounts[row.status] ?? 0) + 1; if (row.refund_error === "music_refund_needs_review") queueCounts.needs_review = (queueCounts.needs_review ?? 0) + 1; }
  const last = signal.data.last_callback_at ? Date.parse(signal.data.last_callback_at) : null;
  const interval = (signal.data.schedule_interval_seconds ?? 120) * 1000;
  // Only a recent authenticated heartbeat proves the managed schedule runs; never assume it.
  const scheduler = last === null ? "unavailable" : Date.now() - last <= interval * 3 ? "active" : "inactive";
  const mp4Jobs = await mp4RecoveryDetails(db, await enrichMp4Jobs(db, mp4.data ?? []));
  const { cardMusicReadiness } = await import("./readiness.server");
  const [readiness, ownerRole] = await Promise.all([data.product === "create_card" ? cardMusicReadiness() : Promise.resolve(null), context.supabase.rpc("has_role", { _user_id: context.userId, _role: "super_admin" })]);
  return { scheduler, queueCounts, history, tariffs, runtime, limits, signal: signal.data, providers: providers.data, mp4: mp4Jobs, mp4Worker: mp4WorkerStatus(), finance, readiness, canActivate: !ownerRole.error && ownerRole.data === true };
});
/** Uses existing global runtime flags; never starts a job or silently activates paid work. */
export const setMusicRuntimeFlag = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(d => z.object({ flag: z.enum(MUSIC_RUNTIME_FLAGS), enabled: z.boolean(), expectedUpdatedAt: z.string().datetime({ offset: true }) }).parse(d)).handler(async ({ data, context }) => {
  const role = await context.supabase.rpc("has_role", { _user_id: context.userId, _role: "super_admin" });
  if (role.error || role.data !== true) throw new Error("forbidden");
  const { cardMusicReadiness } = await import("./readiness.server");
  if (data.enabled) {
    const readiness = await cardMusicReadiness();
    const blocker = readiness.enable[data.flag][0];
    if (blocker) throw new Error(blocker);
  }
  const { musicDb } = await import("./operations.server");
  const { error } = await (await musicDb()).rpc("admin_set_music_runtime_flag", { _actor: context.userId, _flag: data.flag, _enabled: data.enabled, _expected_updated_at: data.expectedUpdatedAt });
  if (error) throw new Error(error.message);
  return { ok: true };
});
type Mp4Row = { id: string; order_id: string; output_key: string; sha256: string | null; size_bytes: number | null };
/** Adds R2/B2 copy status and the order deadline; never moves the deadline. */
async function enrichMp4Jobs<T extends Mp4Row>(db: SupabaseClient<Database>, jobs: T[]) {
  if (!jobs.length) return [];
  const [placements, sessions] = await Promise.all([
    db.from("storage_placements").select("object_key,provider,status,checksum,size_bytes").in("object_key", jobs.map(j => j.output_key)),
    db.from("user_card_attempt_sessions").select("id,purge_after,closed_at").in("id", jobs.map(j => j.order_id)),
  ]);
  if (placements.error || sessions.error) throw new Error("music_administration_unavailable");
  const copy = (job: T, provider: string) => { const p = placements.data.find(x => x.object_key === job.output_key && x.provider === provider); if (!p) return "missing"; return p.status === "present" && job.sha256 && p.checksum === job.sha256 && Number(p.size_bytes) === Number(job.size_bytes) ? "verified" : p.status; };
  return jobs.map(job => { const s = sessions.data.find(x => x.id === job.order_id); return { ...job, r2: copy(job, "r2"), b2: copy(job, "b2"), purge_after: s?.purge_after ?? null, order_closed: Boolean(s?.closed_at) }; });
}
type Mp4Attempt = { error: string | null; providerJobId: string | null; submittedAt: string | null; completedAt: string | null };
/** Adds earlier attempts and the recorded composition charge; the stored input snapshot itself is not returned. */
async function mp4RecoveryDetails<T extends { input_snapshot: unknown; failure_history: unknown }>(db: SupabaseClient<Database>, jobs: T[]) {
  const text = (v: unknown) => typeof v === "string" ? v : null;
  const generation = (job: T) => text((job.input_snapshot as Record<string, unknown> | null)?.["generationId"]);
  const ids = [...new Set(jobs.map(generation).filter((v): v is string => Boolean(v)))];
  const ops = ids.length ? await db.from("music_generation_operations").select("id,request,charge_txn_id,refund_txn_id").in("id", ids) : { data: [], error: null };
  if (ops.error) throw new Error("music_administration_unavailable");
  const { creditTxnTotals } = await import("@/lib/credits/txn-totals.server");
  const totals = await creditTxnTotals(db, ops.data.flatMap(o => [o.charge_txn_id, o.refund_txn_id]).filter((v): v is string => Boolean(v))).catch(() => { throw new Error("music_administration_unavailable"); });
  return jobs.map(({ input_snapshot: _input, failure_history, ...job }) => {
    const id = generation({ input_snapshot: _input, failure_history } as T);
    const op = id ? ops.data.find(o => o.id === id) : undefined;
    const attempts: Mp4Attempt[] = (Array.isArray(failure_history) ? failure_history : []).map(raw => { const a = (raw ?? {}) as Record<string, unknown>; return { error: text(a["error"]), providerJobId: text(a["providerJobId"]), submittedAt: text(a["submittedAt"]), completedAt: text(a["completedAt"]) }; });
    const kind = text((op?.request as Record<string, unknown> | null | undefined)?.["kind"]);
    return { ...job, attempts,
      // null = free library music; otherwise the recorded charge of the composition used by this file.
      music: id ? { operationId: id, kind, charged: op?.charge_txn_id ? -(totals.get(op.charge_txn_id) ?? 0) : null, refunded: op?.refund_txn_id ? totals.get(op.refund_txn_id) ?? 0 : null } : null };
  });
}
const recoveryInput = z.object({ jobId: z.string().uuid(), reason: z.string().trim().min(RECOVERY_REASON_MIN).max(RECOVERY_REASON_MAX) });
async function requireSuperAdmin(client: SupabaseClient<Database>, userId: string) {
  const role = await client.rpc("has_role", { _user_id: userId, _role: "super_admin" });
  if (role.error || role.data !== true) throw new Error("forbidden");
}
/** Recovery of a failed or unresolved Create Card video file. Never submits anything itself: the existing processor and preparation rules do the work. */
export const recoverCardMp4 = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(d => recoveryInput.extend({ action: z.enum(MP4_RECOVERY_ACTIONS) }).parse(d)).handler(async ({ data, context }) => {
  await requireSuperAdmin(context.supabase, context.userId);
  const worker = mp4WorkerStatus();
  if (data.action !== "confirm_failed" && !(worker.endpointConfigured && worker.apiKeyConfigured)) throw new Error("card_mp4_service_not_configured");
  const { musicDb } = await import("./operations.server");
  const { data: status, error } = await (await musicDb()).rpc("admin_recover_create_card_mp4", { _actor: context.userId, _job_id: data.jobId, _action: data.action, _reason: data.reason });
  if (error) throw new Error(error.message);
  return { status };
});
/** Refund of the composition recorded in a definitely failed video file, through the shared credit refund. */
export const refundCardMusic = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(d => recoveryInput.parse(d)).handler(async ({ data, context }) => {
  await requireSuperAdmin(context.supabase, context.userId);
  const { musicDb } = await import("./operations.server");
  const { data: result, error } = await (await musicDb()).rpc("admin_refund_create_card_music", { _actor: context.userId, _job_id: data.jobId, _reason: data.reason });
  if (error) throw new Error(error.message);
  const credits = (result as { credits?: unknown } | null)?.credits;
  return { credits: typeof credits === "number" ? credits : null };
});
/** Reports presence only; secret values never leave the server. */
function mp4WorkerStatus() {
  return { endpointConfigured: /^[a-zA-Z0-9_-]{1,100}$/.test(process.env["CREATE_CARD_MP4_ENDPOINT_ID"] ?? ""), apiKeyConfigured: Boolean(process.env["RUNPOD_API_KEY"]), profile: deploymentProfile };
}
export const setCardMp4Submissions = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(d => z.object({ enabled: z.boolean() }).parse(d)).handler(async ({ data, context }) => {
  await authorize(context.supabase, context.userId);
  const status = mp4WorkerStatus();
  if (data.enabled && !(status.endpointConfigured && status.apiKeyConfigured)) throw new Error("card_mp4_service_not_configured");
  if (data.enabled) {
    const { cardMusicReadiness } = await import("./readiness.server");
    const readiness = await cardMusicReadiness();
    if (!readiness.background) throw new Error("music_background_unavailable");
    if (!readiness.storageConfigured) throw new Error("music_storage_not_configured");
  }
  const { error } = await context.supabase.rpc("admin_set_card_mp4_submissions", { _enabled: data.enabled });
  if (error) throw new Error(error.message);
  return { ok: true };
});
export const saveMusicProcessingLimits = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(d => limitsSchema.parse(d)).handler(async ({ data, context }) => {
  await authorize(context.supabase, context.userId);
  const { error } = await context.supabase.rpc("admin_save_music_limits", { _limits: data });
  if (error) throw new Error(error.message);
  return { ok: true };
});
export const clearMusicProviderPause = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(d => z.object({ provider: z.enum(["Replicate", "Runware"]) }).parse(d)).handler(async ({ data, context }) => {
  await authorize(context.supabase, context.userId);
  const { error } = await context.supabase.rpc("admin_resume_music_provider", { _provider: data.provider });
  if (error) throw new Error(error.message);
  return { ok: true };
});
export const saveProductMusicTariff = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(d => productInput.extend({ kind: z.enum(["instrumental", "vocal"]), price: z.number().int().nonnegative().nullable(), repeatPrice: z.number().int().nonnegative().nullable(), seconds: z.number().int().positive().max(3600).nullable(), enabled: z.boolean() }).parse(d)).handler(async ({ data, context }) => {
  await authorize(context.supabase, context.userId);
  const { error } = await context.supabase.rpc("admin_save_product_music_pricing", { _product: data.product, _kind: data.kind, _price: data.price as number, _repeat_price: data.repeatPrice as number, _seconds: data.seconds as number, _enabled: data.enabled });
  if (error) throw new Error(error.message);
  return { ok: true };
});
/** Aggregates recorded customer purchases only; backup-provider attempts belong to one purchase and never count separately. */
async function musicFinance(db: SupabaseClient<Database>, product: (typeof MUSIC_PRODUCTS)[number]) {
  const ops = await db.from("music_generation_operations").select("id,status,is_repeat,charge_txn_id,refund_txn_id").eq("product", product).eq("origin", "customer").limit(10000);
  if (ops.error) throw new Error("music_administration_unavailable");
  const txnIds = ops.data.flatMap(o => [o.charge_txn_id, o.refund_txn_id]).filter((v): v is string => Boolean(v));
  const { creditTxnTotals } = await import("@/lib/credits/txn-totals.server");
  const amounts = await creditTxnTotals(db, txnIds).catch(() => { throw new Error("music_administration_unavailable"); });
  const opIds = ops.data.map(o => o.id);
  let spend = 0; let unknownCost = 0; let paymentErrors = 0; let fundsErrors = 0;
  for (let i = 0; i < opIds.length; i += 200) {
    const a = await db.from("music_provider_attempts").select("cost_usd,status,error_code").in("operation_id", opIds.slice(i, i + 200));
    if (a.error) throw new Error("music_administration_unavailable");
    for (const row of a.data) {
      if (row.cost_usd === null) { if (row.status === "succeeded" || row.status === "failed") unknownCost++; } else spend += Number(row.cost_usd);
      if (/_402$/.test(row.error_code ?? "")) fundsErrors++;
      if (/_(402|403)$/.test(row.error_code ?? "")) paymentErrors++;
    }
  }
  return {
    purchases: ops.data.filter(o => o.charge_txn_id).length,
    repeats: ops.data.filter(o => o.is_repeat).length,
    collected: ops.data.reduce((n, o) => n - (o.charge_txn_id ? amounts.get(o.charge_txn_id) ?? 0 : 0), 0),
    refunded: ops.data.reduce((n, o) => n + (o.refund_txn_id ? amounts.get(o.refund_txn_id) ?? 0 : 0), 0),
    providerSpendUsd: spend, attemptsWithoutCost: unknownCost, paymentErrors, fundsErrors,
    // Neither configured provider adapter reads an account-balance endpoint, so no balance is shown or estimated.
    balances: [{ provider: "Replicate", balance: null }, { provider: "Runware", balance: null }] as { provider: string; balance: number | null }[],
  };
}
