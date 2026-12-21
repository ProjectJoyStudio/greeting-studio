import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { imageFailureOutcome, type ImagePredictionCheckpoint } from "./image-attempt-policy";
import { isQueueSignal } from "@/lib/admin/generators/failover";

type Failure = { ok: false; errorCode: string; errorMessage: string };
type AttemptResult = { ok: true } | Failure;

export class ImageAttemptError extends Error {
  constructor(public code: string, public canFallback: boolean, public original: unknown) {
    super(code);
  }
}

/** All mutable state is in the database. This object only belongs to one admitted invocation. */
export class ImageAttempt {
  private submitted = false;
  private outcome: "rejected" | "failed" | "result_unusable" | "uncertain" | null = null;
  private confirmedTerminal = false;
  constructor(public id: string, private userId: string, private claimToken: string) {}

  private async settle(action: string, fields: { key?: string; taskId?: string | null; outcome?: string | null; code?: string } = {}) {
    const { data, error } = await supabaseAdmin.rpc("settle_image_attempt", {
      _user_id: this.userId, _id: this.id, _claim_token: this.claimToken, _action: action,
      _provider_key: fields.key ?? undefined, _provider_task_id: fields.taskId ?? undefined,
      _outcome: fields.outcome ?? undefined, _error_code: fields.code?.slice(0, 80),
    });
    const reply = data as { ok?: boolean; state?: string } | null;
    if (error || !reply?.ok || !reply.state) throw new Error("attempt_checkpoint_failed");
    return reply.state;
  }

  checkpoint: ImagePredictionCheckpoint = async (taskId, outcome) => {
    await this.settle("checkpoint", { taskId, outcome });
    if (["succeeded", "failed", "canceled"].includes(outcome)) this.confirmedTerminal = true;
  };

  async provider<T>(key: string, render: (checkpoint: ImagePredictionCheckpoint) => Promise<T>): Promise<T> {
    // A failed durable submission checkpoint MUST stop before the external call.
    this.outcome = "rejected";
    if (await this.settle("submit", { key }) !== "submitting") throw new Error("attempt_not_admitted");
    this.submitted = true;
    this.outcome = "uncertain";
    this.confirmedTerminal = false;
    try {
      const result = await render(this.checkpoint);
      this.outcome = "result_unusable";
      await this.checkpoint(null, "generated");
      return result;
    } catch (error) {
      const evidence = imageFailureOutcome(error);
      // A failed output read after a verified terminal prediction follows the existing unusable-result policy.
      const outcome = evidence === "uncertain" && this.confirmedTerminal ? "failed" : evidence;
      this.outcome = outcome;
      const e = error as { code?: string; taskUUID?: string | null; predictionId?: string | null; diagnostics?: { predictionId?: string | null } } | null;
      const code = e?.code ?? "generation_uncertain";
      await this.settle("checkpoint", { taskId: e?.taskUUID ?? e?.predictionId ?? e?.diagnostics?.predictionId ?? null, outcome });
      if (outcome === "rejected") {
        // Only definite non-acceptance permits the existing configured backup.
        await this.settle("retry_rejected", { outcome, code });
        this.submitted = false;
      }
      throw new ImageAttemptError(code, outcome === "rejected", error);
    }
  }

  /** The generator prompt already prepared for this attempt, so it is never requested twice. */
  async preparedPrompt(): Promise<string | null> {
    const { data } = await supabaseAdmin.from("image_attempt_reservations").select("prepared_prompt")
      .eq("id", this.id).eq("user_id", this.userId).maybeSingle();
    return data?.prepared_prompt?.trim() || null;
  }

  /** Keeps the prepared prompt with the attempt, apart from the customer's own description. */
  async keepPreparedPrompt(english: string): Promise<void> {
    const { error } = await supabaseAdmin.from("image_attempt_reservations").update({ prepared_prompt: english })
      .eq("id", this.id).eq("user_id", this.userId).eq("claim_token", this.claimToken);
    if (error) throw new Error("prepared_prompt_not_kept");
  }

  async consume() {
    if (await this.settle("consume") !== "consumed") throw new Error("attempt_completion_failed");
  }

  async fail(code: string): Promise<"consumed" | "released" | "uncertain"> {
    const uncertain = this.submitted && (!this.outcome || this.outcome === "uncertain");
    const state = await this.settle(uncertain ? "uncertain" : "release", { outcome: this.outcome, code });
    if (state !== "consumed" && state !== "released" && state !== "uncertain") throw new Error("attempt_settlement_failed");
    return state;
  }
}

/** Admit once, replay an existing stored image, or stop. Never reclaim by time. */
export async function withImageAttempt<T extends AttemptResult>(input: {
  userId: string; product: "create_card" | "live_card"; sessionKey: string; requestId: string;
  identity: unknown;
  replay: (id: string) => Promise<T>;
  run: (attempt: ImageAttempt) => Promise<T>;
}): Promise<T | Failure> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(input.identity)));
  const inputHash = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
  const { data, error } = await supabaseAdmin.rpc("reserve_image_attempt", {
    _user_id: input.userId, _product: input.product, _session_key: input.sessionKey,
    _request_id: input.requestId, _input_hash: inputHash,
  });
  if (error) return { ok: false, errorCode: "attempt_reservation_failed", errorMessage: "The attempt could not be reserved." };
  const reservation = data as { ok?: boolean; fresh?: boolean; id?: string; state?: string; error?: string; claimToken?: string } | null;
  if (!reservation?.ok || !reservation.id) return { ok: false, errorCode: reservation?.error ?? "attempt_reservation_failed", errorMessage: "The request was not admitted." };
  const replay = async (): Promise<T | Failure> => {
    try { return await input.replay(reservation.id!); }
    catch { return { ok: false, errorCode: "generation_uncertain", errorMessage: "The stored image could not be returned; retrying does not generate another image." }; }
  };
  if (!reservation.fresh) {
    if (reservation.state === "consumed") return replay();
    return { ok: false, errorCode: reservation.state === "released" ? (reservation.error ?? "generation_failed") : reservation.state === "uncertain" ? "generation_uncertain" : "generation_pending", errorMessage: "This request will not be submitted again." };
  }
  if (!reservation.claimToken) return { ok: false, errorCode: "attempt_reservation_failed", errorMessage: "The attempt could not be claimed." };
  const attempt = new ImageAttempt(reservation.id, input.userId, reservation.claimToken);
  try {
    const result = await input.run(attempt);
    if (result.ok) await attempt.consume();
    else {
      const state = await attempt.fail(result.errorCode);
      if (state === "consumed") return replay();
      if (state === "uncertain") return { ok: false, errorCode: "generation_uncertain", errorMessage: "The provider outcome needs investigation. No retry was submitted." };
    }
    return result;
  } catch (error) {
    // Every permitted generator is busy (or this job is handled elsewhere):
    // nothing was sent, so the attempt is neither returned nor marked
    // uncertain. It stays reserved and the shared queue takes it up again.
    if (isQueueSignal(error)) {
      if ((error as { code?: unknown }).code === "generator_queued") {
        const parked = await supabaseAdmin.rpc("park_image_attempt" as never, {
          _user_id: input.userId, _id: reservation.id, _claim_token: reservation.claimToken,
        } as never);
        // A reservation that cannot be parked simply lapses on its own shortly.
        if (parked.error) console.error("An image attempt could not be parked for the queue.", parked.error);
      }
      throw error;
    }
    const code = error instanceof ImageAttemptError ? error.code : "generation_interrupted";
    try {
      const state = await attempt.fail(code);
      if (state === "consumed") return replay();
      return { ok: false, errorCode: state === "uncertain" ? "generation_uncertain" : code, errorMessage: "The generation did not complete." };
    } catch {
      // A stored result or failed settlement keeps the original hold. A replay can finish it.
      return { ok: false, errorCode: "generation_uncertain", errorMessage: "The operation is retained for recovery; no new submission was made." };
    }
  }
}