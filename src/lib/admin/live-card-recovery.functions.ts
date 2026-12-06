// Admin → User Live Cards: problematic paid animation jobs (uncertain or stuck
// submissions). Read-only status refresh, review marking, recorded resolution
// and an evidence-bound refund of the recorded debit. No resend exists here.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export type ProblemAnimation = {
  id: string;
  user_id: string;
  order_id: string | null;
  status: string;
  submission_state: string | null;
  generator_key: string | null;
  generator_model: string | null;
  price_credits: number | null;
  credits_charged: number | null;
  charge_txn_id: string | null;
  submitted_at: string | null;
  provider_task_id: string | null;
  last_provider_response: string | null;
  last_reconcile_at: string | null;
  recovery_checks: number;
  review_required: boolean;
  review_reason: string | null;
  error_message: string | null;
  admin_resolution: string | null;
  refunded: boolean;
};

async function assertManager(context: { supabase: unknown; userId: string }) {
  const sb = context.supabase as { from: (t: string) => any };
  const { data } = await sb.from("user_roles").select("role").eq("user_id", context.userId).in("role", ["admin", "super_admin"]);
  if (!data?.length) throw new Error("forbidden");
}

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as { from: (t: string) => any };
}

export const listProblemAnimations = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ProblemAnimation[]> => {
    await assertManager(context as never);
    const db = await admin();
    const { data, error } = await db
      .from("live_card_animations")
      .select("id, user_id, session_id, status, submission_state, generator_key, generator_model, price_credits, credits_charged, charge_txn_id, submission_claimed_at, submission_attempts, last_provider_response, last_reconcile_at, recovery_checks, review_required, review_reason, error_message, admin_resolution, metadata")
      .or("submission_state.eq.uncertain,submission_state.eq.submitting,review_required.eq.true,admin_resolution.not.is.null")
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw new Error(error.message);
    return ((data ?? []) as Array<Record<string, any>>).map((r) => {
      const attempts = Array.isArray(r.submission_attempts) ? r.submission_attempts : [];
      const last = attempts[attempts.length - 1] ?? null;
      return {
        id: r.id, user_id: r.user_id, order_id: r.session_id ?? null, status: r.status,
        submission_state: r.submission_state, generator_key: r.generator_key, generator_model: r.generator_model,
        price_credits: r.price_credits, credits_charged: r.credits_charged, charge_txn_id: r.charge_txn_id,
        submitted_at: r.submission_claimed_at, provider_task_id: last?.submissionId ?? null,
        last_provider_response: r.last_provider_response, last_reconcile_at: r.last_reconcile_at,
        recovery_checks: r.recovery_checks ?? 0, review_required: Boolean(r.review_required),
        review_reason: r.review_reason, error_message: r.error_message, admin_resolution: r.admin_resolution ? JSON.stringify(r.admin_resolution.last ?? r.admin_resolution) : null,
        refunded: Boolean(r.metadata?.refunded),
      };
    });
  });

const idInput = z.object({ id: z.string().uuid() });

/** Read-only provider status lookup through the existing recovery step. */
export const refreshProblemAnimation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => idInput.parse(d))
  .handler(async ({ data, context }) => {
    await assertManager(context as never);
    const { recoverSubmission } = await import("@/lib/live-cards/submission-recovery.server");
    return { outcome: await recoverSubmission(data.id, { force: true, actorUserId: (context as { userId: string }).userId }) };
  });

const resolutionInput = z.object({
  id: z.string().uuid(),
  action: z.enum(["mark_review", "note", "refund_confirmed_not_accepted"]),
  note: z.string().trim().min(3).max(1000),
});

export const resolveProblemAnimation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => resolutionInput.parse(d))
  .handler(async ({ data, context }) => {
    await assertManager(context as never);
    const actor = (context as { userId: string }).userId;
    const db = await admin();
    const { data: row } = await db
      .from("live_card_animations")
      .select("id, user_id, status, submission_state, prediction_id, admin_resolution")
      .eq("id", data.id)
      .maybeSingle();
    if (!row) throw new Error("not_found");
    const unresolved = row.status === "preparing" && ["uncertain", "submitting"].includes(row.submission_state ?? "") && !row.prediction_id;
    const history = Array.isArray(row.admin_resolution?.history) ? row.admin_resolution.history : [];
    const entry = { action: data.action, note: data.note, by: actor, at: new Date().toISOString() };
    const resolution = { last: entry, history: [...history, entry] };
    const { logLiveCardEvent } = await import("@/lib/live-cards/lifecycle.server");

    if (data.action !== "refund_confirmed_not_accepted") {
      const { error } = await db
        .from("live_card_animations")
        .update({
          admin_resolution: resolution,
          ...(data.action === "mark_review" && unresolved ? { review_required: true, review_reason: "admin_marked", error_code: "needs_review" } : {}),
        })
        .eq("id", row.id);
      if (error) throw new Error("save_failed");
      await logLiveCardEvent({ actorUserId: actor, ownerUserId: row.user_id, animationId: row.id, stage: "submission_review", detail: entry });
      return { ok: true };
    }

    // Refund only for an unresolved job, with the administrator's recorded
    // evidence that the engine did not accept it; linked to the recorded debit
    // and once per charge (existing refund path).
    if (!unresolved) throw new Error("not_refundable");
    const { data: failed } = await db
      .from("live_card_animations")
      .update({
        status: "failed",
        submission_state: "rejected",
        error_code: "admin_confirmed_not_accepted",
        completed_at: new Date().toISOString(),
        review_required: false,
        admin_resolution: resolution,
      })
      .eq("id", row.id)
      .eq("status", "preparing")
      .eq("submission_state", row.submission_state)
      .is("prediction_id", null)
      .select("id")
      .maybeSingle();
    if (!failed) throw new Error("state_changed");
    const { refundFailedAnimation } = await import("@/lib/live-cards/charge.server");
    const refunded = await refundFailedAnimation(row.id, "admin_confirmed_not_accepted");
    await logLiveCardEvent({ actorUserId: actor, ownerUserId: row.user_id, animationId: row.id, stage: "submission_review", detail: { ...entry, refunded } });
    return { ok: true, refunded };
  });
