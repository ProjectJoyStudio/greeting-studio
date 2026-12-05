import { musicDb } from "./operations.server";

export async function musicLimits() {
  const { data, error } = await (await musicDb()).from("music_processing_limits").select("*").eq("id", true).single();
  if (error || !data) throw new Error("music_limits_unavailable");
  return data;
}

/** Provider-local pause, never disables the other provider or reconciliation. */
export async function pauseMusicProvider(provider: string, reason: string) {
  const { error } = await (await musicDb()).from("music_provider_capacity").update({
    pause_reason: reason,
    paused_until: reason.endsWith("429") ? new Date(Date.now() + 120_000).toISOString() : null,
    updated_at: new Date().toISOString(),
  }).eq("provider", provider);
  if (error) throw new Error("music_provider_pause_unavailable");
}

/** Consumed by the fixed managed periodic callback (/api/public/music-process). */
export async function refreshMusicQueueSignal() {
  const db = await musicDb();
  const snapshot = await db.from("music_queue_signal").select("revision").eq("id", true).single();
  if (snapshot.error || !snapshot.data) throw new Error("music_queue_unavailable");
  const { data, error } = await db.rpc("music_queue_dispatch_plan");
  if (error) throw new Error("music_queue_unavailable");
  const plan = data as { pending: boolean; nextAttemptAt: string | null; desiredState: "idle" | "paused" | "running" | "blocked" };
  const result = await db.from("music_queue_signal").update({ desired_state: plan.desiredState, next_attempt_at: plan.nextAttemptAt, external_reason: null, updated_at: new Date().toISOString() }).eq("id", true).eq("revision", snapshot.data.revision).select("id");
  if (result.error) throw new Error("music_queue_signal_unavailable");
  // Revision CAS prevents a drain racing with a newly enqueued operation.
  return { ...plan, changedDuringDispatch: !result.data?.length, schedulingConfigured: true };
}

export const MUSIC_SCHEDULE_INTERVAL_SECONDS = 120;
/** Cheap pre-check: true when music, refund, saving or accepted MP4 work exists. Empty queues exit without provider calls. */
export async function musicQueueHasWork() {
  const db = await musicDb();
  const [{ data, error }, mp4] = await Promise.all([
    db.rpc("music_queue_dispatch_plan"),
    db.from("create_card_mp4_jobs").select("id", { count: "exact", head: true }).in("status", ["queued", "submitting", "processing", "verifying"]),
  ]);
  if (error || mp4.error) throw new Error("music_queue_unavailable");
  const plan = data as { pending: boolean };
  return Boolean(plan.pending) || (mp4.count ?? 0) > 0;
}
export async function recordMusicCallback(result: string) {
  await (await musicDb()).from("music_queue_signal").update({ last_callback_at: new Date().toISOString(), last_callback_result: result.slice(0, 120), schedule_interval_seconds: MUSIC_SCHEDULE_INTERVAL_SECONDS }).eq("id", true);
}
