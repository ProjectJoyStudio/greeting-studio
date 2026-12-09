// Server-only: sends one durably recorded, already charged Live Card animation
// to an engine. The row and its charge exist before this runs (database RPC
// begin_live_card_animation / retry_live_card_animation_charge); a one-time
// submission token fences the single owner allowed to contact an engine.

import type { VideoRequest } from "./generators/contracts.server";

export type SubmissionOutcome = "accepted" | "rejected" | "uncertain" | "not_owner" | "queued";

/** How long a charged animation may wait for a free generator before it is refused and refunded. */
export const CAPACITY_QUEUE_SECONDS = 6 * 60 * 60;

type Db = {
  from: (t: string) => any;
};

async function db(): Promise<Db> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as Db;
}

export async function submitRecordedAnimation(input: {
  animationId: string;
  token: string;
  request: Omit<VideoRequest, "submissionId">;
  /** How long this call itself waits for a place; the background dispatcher waits briefly. */
  waitMs?: number;
}): Promise<{ outcome: SubmissionOutcome; errorCode?: string; errorMessage?: string; generatorKey?: string }> {
  const admin = await db();
  const { startVideoRequest } = await import("./generators/router.server");
  const { GeneratorError } = await import("./generators/contracts.server");

  // Claim: pending -> submitting, only for the token holder. After this point a
  // crash leaves "submitting", which is never taken over automatically.
  const { data: claimed } = await admin
    .from("live_card_animations")
    .update({ submission_state: "submitting", submission_claimed_at: new Date().toISOString() })
    .eq("id", input.animationId)
    .eq("submission_token", input.token)
    .eq("submission_state", "pending")
    .eq("status", "preparing")
    .select("id, submission_attempts, capacity_queued_at, capacity_wait_deadline")
    .maybeSingle();
  if (!claimed) return { outcome: "not_owner" };
  let attempts: unknown[] = Array.isArray(claimed.submission_attempts) ? claimed.submission_attempts : [];
  // The configured waiting limit of animations; the established six hours when it cannot be read.
  const { waitSecondsFor } = await import("@/lib/generation-queue/wait-limits.server");
  // An animation already in the waiting line keeps the deadline fixed when it
  // entered it; only a fresh attempt takes the limit configured now.
  const fixed = claimed.capacity_queued_at && claimed.capacity_wait_deadline ? Date.parse(claimed.capacity_wait_deadline) : NaN;
  const hold = Number.isFinite(fixed)
    ? Math.max(60, Math.floor((fixed - Date.now()) / 1000))
    : await waitSecondsFor("live_cards.animation", CAPACITY_QUEUE_SECONDS);

  try {
    const routed = await startVideoRequest(input.request, async (attempt) => {
      attempts = [...attempts, { ...attempt, at: new Date().toISOString() }];
      const { data: ok, error } = await admin
        .from("live_card_animations")
        .update({
          submission_attempts: attempts,
          generator_key: attempt.generatorKey,
          generator_model: attempt.generatorModel,
        })
        .eq("id", input.animationId)
        .eq("submission_token", input.token)
        .eq("submission_state", "submitting")
        .select("id")
        .maybeSingle();
      if (error || !ok) {
        // Nothing has been sent to this engine yet.
        throw new GeneratorError("checkpoint_failed", "The submission could not be recorded.", attempt.generatorKey, true);
      }
    }, {
      id: input.animationId,
      holdSeconds: hold,
      ...(input.waitMs !== undefined ? { waitMs: input.waitMs } : {}),
    });
    const { data: saved } = await admin
      .from("live_card_animations")
      .update({
        status: "queued",
        submission_state: "accepted",
        capacity_queued_at: null,
        prediction_id: routed.jobId,
        generator_key: routed.generatorKey,
        generator_model: routed.generatorModel,
      })
      .eq("id", input.animationId)
      .eq("submission_token", input.token)
      .select("id")
      .maybeSingle();
    if (!saved) {
      // Accepted by the engine but not stored: keep the charge, never resend.
      await markUncertain(admin, input, "accept_not_saved", `Accepted job ${routed.jobId} could not be saved.`);
      return { outcome: "uncertain", errorCode: "submission_uncertain", generatorKey: routed.generatorKey };
    }
    return { outcome: "accepted", generatorKey: routed.generatorKey };
  } catch (err) {
    const rejected = err instanceof GeneratorError && err.rejected;
    const errorCode = err instanceof GeneratorError ? err.code : "unknown";
    const errorMessage = (err instanceof Error ? err.message : "The animation could not be started.").slice(0, 500);
    if (rejected && errorCode === "generator_queued") {
      // Every permitted generator is busy and nothing was sent: the charged
      // animation goes back to "pending" and keeps its turn in the shared
      // queue. The scheduled Live Cards sweep sends it when a place frees up.
      const { data: waiting } = await admin
        .from("live_card_animations")
        .update({ submission_state: "pending", error_code: "waiting_for_generator", error_message: null })
        .eq("id", input.animationId)
        .eq("submission_token", input.token)
        .eq("submission_state", "submitting")
        .select("id, capacity_queued_at")
        .maybeSingle();
      if (waiting) {
        if (!waiting.capacity_queued_at) {
          await admin
            .from("live_card_animations")
            .update({ capacity_queued_at: new Date().toISOString() })
            .eq("id", input.animationId)
            .is("capacity_queued_at", null);
        }
        return { outcome: "queued", errorCode: "waiting_for_generator" };
      }
      // The record changed underneath: leave it to recovery, never resend.
      return { outcome: "not_owner" };
    }
    if (!rejected) {
      await markUncertain(admin, input, errorCode, errorMessage);
      return { outcome: "uncertain", errorCode: "submission_uncertain", errorMessage };
    }
    const { data: failed } = await admin
      .from("live_card_animations")
      .update({
        status: "failed",
        submission_state: "rejected",
        capacity_queued_at: null,
        error_code: errorCode,
        error_message: errorMessage,
        completed_at: new Date().toISOString(),
      })
      .eq("id", input.animationId)
      .eq("submission_token", input.token)
      .select("id")
      .maybeSingle();
    // A refused job no longer waits for a generator.
    await (await import("@/lib/admin/generators/runtime.server"))
      .leaveGeneratorQueue(`live_cards.animation:${input.animationId}`);
    if (failed) {
      // Confirmed not accepted: refund the recorded charge (once per charge).
      const { refundFailedAnimation } = await import("./charge.server");
      await refundFailedAnimation(input.animationId, errorCode);
    }
    return { outcome: "rejected", errorCode, errorMessage };
  }
}

async function markUncertain(
  admin: Db,
  input: { animationId: string; token: string },
  cause: string,
  message: string,
): Promise<void> {
  // Status stays "preparing" without a job id: reconciliation skips it, the
  // card's paid start keeps returning this row, and no refund is made.
  await admin
    .from("live_card_animations")
    .update({
      submission_state: "uncertain",
      error_code: "submission_uncertain",
      error_message: `${cause}: ${message}`.slice(0, 500),
    })
    .eq("id", input.animationId)
    .eq("submission_token", input.token);
}
