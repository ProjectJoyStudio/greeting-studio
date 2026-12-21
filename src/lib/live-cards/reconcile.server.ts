// ---------------------------------------------------------------------------
// Background completion of live greeting card animations.
//
// Generation continues on the engine even when nobody is watching the creation
// page. This module finishes the work for a running animation with service
// rights: it polls the engine, stores the finished video and leaves the card
// in the owner's account as an unfinished live greeting card, ready to be
// continued later. It never starts a new generation.
// ---------------------------------------------------------------------------

const PENDING = ["preparing", "queued", "processing", "storing"];

type PendingRow = {
  id: string;
  user_id: string;
  status: string;
  generator_key: string | null;
  generator_model?: string | null;
  prediction_id: string | null;
  title: string | null;
  duration_seconds: number | null;
  source_bucket?: string | null;
  source_path?: string | null;
  source_card_id?: string | null;
};

export type ReconcileOutcome = "pending" | "ready" | "failed" | "skipped";

/** Finishes one animation if the engine is done with it. Never throws. */
export async function reconcileAnimation(animationId: string): Promise<ReconcileOutcome> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("live_card_animations")
    .select("id, user_id, status, generator_key, generator_model, prediction_id, title, duration_seconds, source_bucket, source_path, source_card_id")
    .eq("id", animationId)
    .maybeSingle();
  const row = data as PendingRow | null;
  if (!row) return "skipped";
  if (!PENDING.includes(row.status) || !row.prediction_id) return "skipped";
  // Lease: concurrent sweeps/page polls never process the same animation twice.
  const { data: claimed } = await supabaseAdmin.rpc("claim_live_card_reconcile" as never, { _id: row.id } as never);
  if (claimed !== true) return "skipped";
  try {
    return await reconcileClaimed(row);
  } finally {
    await supabaseAdmin.from("live_card_animations").update({ reconcile_until: null } as never).eq("id", row.id);
  }
}

async function reconcileClaimed(row: PendingRow): Promise<ReconcileOutcome> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  const { logLiveCardEvent } = await import("./lifecycle.server");
  const patch = async (values: Record<string, unknown>) => {
    await supabaseAdmin.from("live_card_animations").update(values as never).eq("id", row.id);
  };

  try {
    const { pollVideoRequest } = await import("./generators/router.server");
    const progress = await pollVideoRequest(row.generator_key ?? "", row.prediction_id ?? "", row.generator_model ?? null);

    if (progress.state === "queued" || progress.state === "processing") {
      if (row.status !== progress.state) await patch({ status: progress.state });
      return "pending";
    }
    if (progress.state === "failed") {
      await patch({
        status: "failed",
        error_code: progress.errorCode,
        error_message: progress.errorMessage,
        completed_at: new Date().toISOString(),
      });
      // A genuine failure gives the recorded charge back exactly once.
      await (await import("./charge.server")).refundFailedAnimation(row.id, "generation_failed");
      await notifyOwner(row, "live_card.failed");
      await logLiveCardEvent({
        actorUserId: null,
        ownerUserId: row.user_id,
        animationId: row.id,
        stage: "failed",
        ok: false,
        detail: { step: "generation", errorCode: progress.errorCode, background: true },
      });
      return "failed";
    }

    const { liveCardsVideoBucket } = await import("./env.server");
    const bucket = liveCardsVideoBucket();
    const res = await fetch(progress.url);
    if (!res.ok) {
      await patch({
        status: "failed",
        error_code: "download_failed",
        error_message: `Could not fetch the animation (${res.status}).`,
        completed_at: new Date().toISOString(),
      });
      // A genuine failure gives the recorded charge back exactly once.
      await (await import("./charge.server")).refundFailedAnimation(row.id, "generation_failed");
      await notifyOwner(row, "live_card.failed");
      return "failed";
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    const { stripAudioTrack } = await import("./mp4-audio.server");
    const silent = stripAudioTrack(bytes);
    const { readMp4DurationSeconds } = await import("./mp4-duration.server");
    const deliveredDuration = readMp4DurationSeconds(bytes);
    // Same provider as the project's source picture; exact R2 key per
    // animation, so a repeated callback never creates a duplicate file.
    let storagePath: string;
    let bucketUsed: string;
    try {
      const st = await import("./storage.server");
      ({ bucket: bucketUsed, path: storagePath } = await st.storeLiveAnimation({
        sourceBucket: row.source_bucket ?? null, sourcePath: row.source_path ?? null, ownerId: row.user_id,
        animationId: row.id, legacyBucket: bucket, bytes: silent, contentType: progress.contentType, extension: progress.fileExtension,
      }));
    } catch (err) {
      await patch({
        status: "failed",
        error_code: "storage_failed",
        error_message: err instanceof Error ? err.message : "storage_failed",
        completed_at: new Date().toISOString(),
      });
      // A genuine failure gives the recorded charge back exactly once.
      await (await import("./charge.server")).refundFailedAnimation(row.id, "generation_failed");
      await notifyOwner(row, "live_card.failed");
      return "failed";
    }

    // Origin record for AI content marking: a generator animated the project's picture.
    {
      const marking = await import("@/lib/content-marking/products.server");
      await marking.noteContentOperation({
        ...marking.contentKeys.liveAnimation(row.id), media: "video", kind: "ai_generate", operationKey: `live_card:animation:${row.id}`,
        userId: row.user_id, generator: row.generator_key,
        ...(row.source_card_id ? { sources: [marking.contentKeys.liveImage(row.source_card_id)] } : {}),
      });
    }
    // The finished animation stays unfinalised on purpose: it belongs to the
    // owner's "unfinished live greeting cards" until the greeting is added.
    await patch({
      status: "ready",
      storage_bucket: bucketUsed,
      storage_path: storagePath,
      sound_enabled: false,
      completed_at: new Date().toISOString(),
      deleted_at: null,
      purge_after: null,
    });
    await logLiveCardEvent({
      actorUserId: null,
      ownerUserId: row.user_id,
      animationId: row.id,
      stage: "generation_completed",
      detail: {
        bucket: bucketUsed,
        path: storagePath,
        background: true,
        model: row.generator_key,
        selectedDurationSeconds: row.duration_seconds,
        returnedDurationSeconds: deliveredDuration,
        durationMismatch:
          deliveredDuration !== null &&
          row.duration_seconds !== null &&
          Math.abs(deliveredDuration - row.duration_seconds) > 0.75,
      },
    });
    await notifyOwner(row, "live_card.ready");
    return "ready";
  } catch {
    // Transient engine or network trouble — the next pass tries again.
    return "pending";
  }
}

/** Tells the owner that the card is waiting in the personal account. */
async function notifyOwner(row: PendingRow, type: string): Promise<void> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("notification_jobs").insert({
      user_id: row.user_id,
      notification_type: type,
      channel: "in_app",
      status: "pending",
      payload: { animation_id: row.id, title: row.title ?? null } as never,
    });
    const { logLiveCardEvent } = await import("./lifecycle.server");
    await logLiveCardEvent({
      actorUserId: null,
      ownerUserId: row.user_id,
      animationId: row.id,
      stage: "notification_sent",
    });
  } catch {
    /* a missing notification must never lose the card */
  }
}

/** Finishes every running animation of one person. */
export async function reconcileUserAnimations(userId: string): Promise<number> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("live_card_animations")
    .select("id")
    .eq("user_id", userId)
    .in("status", PENDING)
    .limit(20);
  const ids = ((data ?? []) as { id: string }[]).map((r) => r.id);
  // Finished work is collected side by side: one slow download must not hold
  // back every other card of the same person.
  const outcomes = await Promise.all(ids.map((id) => reconcileAnimation(id)));
  return outcomes.filter((o) => o === "ready" || o === "failed").length;
}

/** Platform-wide sweep used by the scheduled background job. */
export async function reconcilePendingAnimations(limit = 40): Promise<{
  checked: number;
  ready: number;
  failed: number;
}> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  // Uncertain / stuck paid submissions first: read-only recovery, never a resend.
  try {
    await (await import("./submission-recovery.server")).recoverStuckSubmissions(20);
  } catch {
    /* recovery must never block the normal sweep */
  }
  // Charged animations waiting for a free generator: sent in the order they queued.
  try {
    await dispatchQueuedAnimations(10);
  } catch (err) {
    console.error("Queued Live Card animations could not be dispatched in this sweep.", err);
  }
  const { data } = await supabaseAdmin
    .from("live_card_animations")
    .select("id")
    .in("status", PENDING)
    .not("prediction_id", "is", null)
    .order("created_at", { ascending: true })
    .limit(limit);
  const ids = ((data ?? []) as { id: string }[]).map((r) => r.id);
  let ready = 0;
  let failed = 0;
  for (const id of ids) {
    const outcome = await reconcileAnimation(id);
    if (outcome === "ready") ready += 1;
    if (outcome === "failed") failed += 1;
  }
  return { checked: ids.length, ready, failed };
}

type QueuedRow = PendingRow & {
  submission_token: string | null;
  capacity_queued_at: string | null;
  /** Fixed when the animation entered the waiting line; null on older rows. */
  capacity_wait_deadline?: string | null;
  prompt: string | null;
  prompt_en: string | null;
  aspect_ratio: string | null;
  resolution: string | null;
};

/**
 * The durable waiting queue of Live Card animations.
 *
 * A charged animation that found every permitted generator busy stays
 * "preparing / pending" with capacity_queued_at set and keeps its turn in the
 * shared generator queue. This step — run by the scheduled Live Cards sweep,
 * with no customer page open — sends the oldest waiting animations as places
 * free up. Each one is sent through the same token-fenced submission as a
 * fresh start, so two sweeps can never send the same animation twice. An
 * animation that waited longer than the allowed time was never sent: it is
 * refused and its recorded charge is returned once.
 */
export async function dispatchQueuedAnimations(limit = 10): Promise<{ waiting: number; sent: number; expired: number }> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const runtime = await import("@/lib/admin/generators/runtime.server");
  const { submitRecordedAnimation, CAPACITY_QUEUE_SECONDS } = await import("./animation-submission.server");
  try {
    await runtime.reconcileGeneratorCapacity();
  } catch {
    /* stale reservations also lapse on their own */
  }
  const { data } = await supabaseAdmin
    .from("live_card_animations")
    .select("id, user_id, status, generator_key, prediction_id, title, duration_seconds, source_bucket, source_path, submission_token, capacity_queued_at, capacity_wait_deadline, prompt, prompt_en, aspect_ratio, resolution" as never)
    .eq("status", "preparing")
    .eq("submission_state", "pending")
    .not("capacity_queued_at" as never, "is", null)
    .order("capacity_queued_at" as never, { ascending: true })
    .limit(limit);
  const rows = (data ?? []) as unknown as QueuedRow[];
  const keyOf = (id: string) => `live_cards.animation:${id}`;
  const { waitSecondsFor } = await import("@/lib/generation-queue/wait-limits.server");
  const limitSeconds = await waitSecondsFor("live_cards.animation", CAPACITY_QUEUE_SECONDS);
  // Attended jobs keep their place in line ahead of newer requests.
  await runtime.touchQueuedJobs(rows.map((r) => keyOf(r.id))).catch(() => undefined);

  let sent = 0;
  let expired = 0;
  let waiting = 0;
  for (const row of rows) {
    const { data: claimed } = await supabaseAdmin.rpc("claim_live_card_reconcile" as never, { _id: row.id } as never);
    if (claimed !== true) continue;
    try {
      const queuedAt = row.capacity_queued_at ? Date.parse(row.capacity_queued_at) : NaN;
      const fixed = row.capacity_wait_deadline ? Date.parse(row.capacity_wait_deadline) : NaN;
      // The stored deadline decides; rows from before it existed keep the earlier rule.
      const tooOld = Number.isFinite(fixed)
        ? Date.now() > fixed
        : Number.isFinite(queuedAt) && Date.now() - queuedAt > limitSeconds * 1000;
      if (tooOld || !row.submission_token || !row.source_path) {
        // Never sent to any provider: a confirmed refusal, refunded once.
        const code = tooOld ? "queue_expired" : "image_missing";
        const { data: done } = await supabaseAdmin
          .from("live_card_animations")
          .update({
            status: "failed",
            submission_state: "rejected",
            capacity_queued_at: null,
            error_code: code,
            error_message: tooOld ? "No generator became free in time; nothing was sent." : "The source picture could not be read.",
            completed_at: new Date().toISOString(),
          } as never)
          .eq("id", row.id)
          .eq("status", "preparing")
          .eq("submission_state", "pending")
          .select("id")
          .maybeSingle();
        await runtime.leaveGeneratorQueue(keyOf(row.id));
        if (done) {
          await (await import("./charge.server")).refundFailedAnimation(row.id, code);
          await notifyOwner(row, "live_card.failed");
          expired += 1;
        }
        continue;
      }
      const { signLiveFile } = await import("./storage.server");
      const { liveCardsVideoResolution } = await import("./env.server");
      const imageUrl = await signLiveFile(row.source_bucket ?? null, row.source_path, 60 * 60 * 2);
      if (!imageUrl) continue;
      const result = await submitRecordedAnimation({
        animationId: row.id,
        token: row.submission_token,
        request: {
          imageUrl,
          prompt: row.prompt_en ?? row.prompt ?? "",
          durationSeconds: row.duration_seconds ?? 5,
          aspectRatio: row.aspect_ratio ?? "1:1",
          resolution: row.resolution ?? liveCardsVideoResolution(),
        },
        // The sweep never holds a place hostage: it looks, and moves on.
        waitMs: 3_000,
      });
      if (result.outcome === "accepted") sent += 1;
      else if (result.outcome === "rejected") await notifyOwner(row, "live_card.failed");
      else if (result.outcome === "queued") {
        waiting += 1;
        // The oldest job found no place: the ones behind it wait their turn too.
        break;
      }
    } finally {
      await supabaseAdmin.from("live_card_animations").update({ reconcile_until: null } as never).eq("id", row.id);
    }
  }
  return { waiting, sent, expired };
}
