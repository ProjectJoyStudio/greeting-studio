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

/** A durable signal is not an installed scheduler. A managed bridge must consume it. */
export async function refreshMusicQueueSignal() {
  const db = await musicDb();
  const snapshot = await db.from("music_queue_signal").select("revision").eq("id", true).single();
  if (snapshot.error || !snapshot.data) throw new Error("music_queue_unavailable");
  const { data, error } = await db.rpc("music_queue_dispatch_plan");
  if (error) throw new Error("music_queue_unavailable");
  const plan = data as { pending: boolean; nextAttemptAt: string | null; desiredState: "idle" | "paused" | "running" | "blocked" };
  const result = await db.from("music_queue_signal").update({ desired_state: plan.desiredState, next_attempt_at: plan.nextAttemptAt, external_reason: "managed_scheduling_bridge_not_configured", updated_at: new Date().toISOString() }).eq("id", true).eq("revision", snapshot.data.revision).select("id");
  if (result.error) throw new Error("music_queue_signal_unavailable");
  // Revision CAS prevents a drain racing with a newly enqueued operation.
  return { ...plan, changedDuringDispatch: !result.data?.length, schedulingConfigured: false };
}
