// Server-only: recovery of paid Live Card animations whose engine submission
// outcome is unknown ("uncertain") or whose submitting owner disappeared
// ("submitting" past a safe threshold). Never starts a generation, never
// switches engine and never refunds without proof that nothing was accepted:
// - no recorded checkpoint -> the engine was never contacted (checkpoint
//   precedes every send) -> confirmed not submitted -> existing refund;
// - recorded accepted job id -> resume normal monitoring;
// - Runware -> read-only getResponse by the pre-recorded taskUUID;
// - otherwise (or lookup never conclusive) -> durable administrator review.

const STUCK_MS = 10 * 60_000;
const CHECK_SPACING_MS = 2 * 60_000;
const MAX_CHECKS = 6;

type Row = {
  id: string;
  user_id: string;
  status: string;
  submission_state: string | null;
  submission_token: string | null;
  submission_claimed_at: string | null;
  submission_attempts: unknown;
  error_message: string | null;
  generator_key: string | null;
  review_required: boolean;
  recovery_checks: number;
  last_reconcile_at: string | null;
};

export type RecoveryOutcome =
  | "skipped"
  | "accepted"
  | "not_submitted_refunded"
  | "still_unknown"
  | "review_required";

async function db() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as { from: (t: string) => any; rpc: (f: string, a: unknown) => any };
}

type Attempt = { generatorKey?: string; generatorModel?: string; submissionId?: string };

function lastAttempt(row: Row): Attempt | null {
  const list = Array.isArray(row.submission_attempts) ? (row.submission_attempts as Attempt[]) : [];
  return list.length ? list[list.length - 1]! : null;
}

/** Read-only Runware lookup: "found" only when the provider returned this task. */
async function runwareLookup(taskUUID: string): Promise<{ found: boolean; note: string }> {
  try {
    const { runwareTasks } = await import("@/lib/runware/runware.server");
    const rows = await runwareTasks([{ taskType: "getResponse", taskUUID }]);
    const row = rows.find((r) => String(r["taskUUID"] ?? "") === taskUUID) ?? null;
    if (row) return { found: true, note: `runware:${String(row["status"] ?? "found")}` };
    return { found: false, note: "runware:no_task_returned" };
  } catch (err) {
    return { found: false, note: `runware_lookup_failed:${(err instanceof Error ? err.message : "error").slice(0, 200)}` };
  }
}

export function isRecoverable(row: Pick<Row, "status" | "submission_state" | "submission_claimed_at">, now = Date.now()): boolean {
  if (row.status !== "preparing") return false;
  if (row.submission_state === "uncertain") return true;
  if (row.submission_state !== "submitting") return false;
  const at = row.submission_claimed_at ? Date.parse(row.submission_claimed_at) : NaN;
  return Number.isFinite(at) && now - at > STUCK_MS;
}

/** One recovery step for one animation, under the existing reconcile lease. */
export async function recoverSubmission(animationId: string, opts: { force?: boolean; actorUserId?: string | null } = {}): Promise<RecoveryOutcome> {
  const admin = await db();
  const { data } = await admin
    .from("live_card_animations")
    .select("id, user_id, status, submission_state, submission_token, submission_claimed_at, submission_attempts, error_message, generator_key, review_required, recovery_checks, last_reconcile_at")
    .eq("id", animationId)
    .maybeSingle();
  const row = data as Row | null;
  if (!row || !isRecoverable(row)) return "skipped";
  if (!opts.force && row.review_required) return "skipped";
  if (!opts.force && row.last_reconcile_at && Date.now() - Date.parse(row.last_reconcile_at) < CHECK_SPACING_MS) return "skipped";

  const { data: claimed } = await admin.rpc("claim_live_card_reconcile", { _id: row.id });
  if (claimed !== true) return "skipped";
  const { logLiveCardEvent } = await import("./lifecycle.server");
  // Every write is fenced on the observed state and token.
  const fenced = (values: Record<string, unknown>) =>
    admin
      .from("live_card_animations")
      .update({ ...values, last_reconcile_at: new Date().toISOString() })
      .eq("id", row.id)
      .eq("status", "preparing")
      .eq("submission_state", row.submission_state)
      .eq("submission_token", row.submission_token)
      .select("id")
      .maybeSingle();
  const log = (detail: Record<string, unknown>, ok = true) =>
    logLiveCardEvent({ actorUserId: opts.actorUserId ?? null, ownerUserId: row.user_id, animationId: row.id, stage: "submission_recovery", ok, detail });

  try {
    const attempt = lastAttempt(row);

    // A. Never contacted an engine: the checkpoint precedes every send.
    if (row.submission_state === "submitting" && !attempt) {
      const { data: done } = await fenced({
        status: "failed",
        submission_state: "rejected",
        error_code: "not_submitted",
        error_message: "Submission stopped before any engine was contacted.",
        completed_at: new Date().toISOString(),
      });
      if (!done) return "skipped";
      await (await import("./charge.server")).refundFailedAnimation(row.id, "not_submitted");
      await log({ outcome: "not_submitted_refunded" });
      return "not_submitted_refunded";
    }

    // B1. Engine accepted, but saving its job id failed: it is in the diagnostics.
    const saved = /Accepted job (\S+) could not be saved/.exec(row.error_message ?? "");
    const resume = async (jobId: string, generatorKey: string | null | undefined, note: string) => {
      const { data: done } = await fenced({
        status: "queued",
        submission_state: "accepted",
        prediction_id: jobId,
        ...(generatorKey ? { generator_key: generatorKey } : {}),
        error_code: null,
        review_required: false,
        last_provider_response: note,
        recovery_checks: row.recovery_checks + 1,
      });
      if (!done) return "skipped" as const;
      await log({ outcome: "accepted", note });
      return "accepted" as const;
    };
    if (saved?.[1]) return await resume(saved[1], attempt?.generatorKey ?? row.generator_key, "recorded_accepted_job");

    // B2. Runware: read-only lookup by the taskUUID recorded before sending.
    // An added Runware model is recognised by the model identifier recorded with the attempt.
    const { modelIdProblem } = await import("@/lib/admin/generators/custom");
    const sentToRunware = attempt?.generatorKey?.startsWith("rw_") === true
      || (attempt?.generatorKey?.startsWith("cx_") === true && modelIdProblem("Runware", attempt.generatorModel ?? "") === null);
    if (attempt?.submissionId && sentToRunware) {
      const look = await runwareLookup(attempt.submissionId);
      if (look.found) return await resume(attempt.submissionId, attempt.generatorKey, look.note);
      const checks = row.recovery_checks + 1;
      const review = checks >= MAX_CHECKS;
      await fenced({
        submission_state: "uncertain",
        error_code: review ? "needs_review" : "submission_uncertain",
        last_provider_response: look.note,
        recovery_checks: checks,
        ...(review ? { review_required: true, review_reason: "runware_task_not_confirmed" } : {}),
      });
      await log({ outcome: review ? "review_required" : "still_unknown", note: look.note }, false);
      return review ? "review_required" : "still_unknown";
    }

    // C. No safe lookup (e.g. Replicate has no client-chosen id): administrator review.
    await fenced({
      submission_state: "uncertain",
      error_code: "needs_review",
      review_required: true,
      review_reason: attempt ? "provider_has_no_lookup_by_submission" : "submission_outcome_unknown",
      last_provider_response: "no_lookup_available",
      recovery_checks: row.recovery_checks + 1,
    });
    await log({ outcome: "review_required", generator: attempt?.generatorKey ?? null }, false);
    return "review_required";
  } finally {
    await admin.from("live_card_animations").update({ reconcile_until: null }).eq("id", row.id);
  }
}

/** Sweep step used by the existing scheduled Live Cards reconciliation. */
export async function recoverStuckSubmissions(limit = 20): Promise<{ checked: number; accepted: number; review: number }> {
  const admin = await db();
  const { data } = await admin
    .from("live_card_animations")
    .select("id, status, submission_state, submission_claimed_at")
    .eq("status", "preparing")
    .in("submission_state", ["submitting", "uncertain"])
    .eq("review_required", false)
    .order("created_at", { ascending: true })
    .limit(limit);
  const ids = ((data ?? []) as Row[]).filter((r) => isRecoverable(r)).map((r) => r.id);
  let accepted = 0;
  let review = 0;
  for (const id of ids) {
    const o = await recoverSubmission(id);
    if (o === "accepted") accepted += 1;
    if (o === "review_required") review += 1;
  }
  return { checked: ids.length, accepted, review };
}
