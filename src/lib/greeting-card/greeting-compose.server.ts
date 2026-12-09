// Server-only: writes a greeting from keywords. Runs for the customer's own
// request and, when every writing engine was busy, later from the shared
// generation queue — the same code in both cases.
import type { JobOutcome, JobView } from "@/lib/generation-queue/queue.server";
import type { GreetingComposeError, GreetingComposeResult } from "./cards.functions";

export interface GreetingComposeInput {
  keywords: string[];
  language: string;
  occasion: string;
  product: string;
  orderRef: string | null;
}

export async function composeGreeting(
  data: GreetingComposeInput,
  context: { userId: string },
): Promise<{ ok: boolean; text: string; errorMessage?: GreetingComposeError }> {

    // Diagnostics name the stage and category only; keywords and the greeting are never logged.
    const started = Date.now();
    const log = (stage: string, extra: Record<string, unknown> = {}) =>
      console.info(
        `[greeting-compose] ${JSON.stringify({ stage, product: data.product, order: data.orderRef, user: context.userId, keywords: data.keywords.length, language: data.language, ms: Date.now() - started, ...extra })}`,
      );
    const fail = (errorMessage: GreetingComposeError, extra: Record<string, unknown> = {}) => {
      log("failed", { category: errorMessage, ...extra });
      return { ok: false, text: "", errorMessage };
    };
    log("received");
    if (data.keywords.length === 0) return fail("no_keywords", { providerCalled: false });
    const languageNames: Record<string, string> = {
      en: "English",
      ru: "Russian",
      de: "German",
      uk: "Ukrainian",
      fr: "French",
      pl: "Polish",
    };

    // The engine comes from Admin → Generators; the instructions are unchanged.
    const functionId = "greeting_cards.greeting_text";
    log("provider_call", { function: functionId });
    let text = "";
    try {
      const { completeText } = await import("@/lib/ai/text-engine.server");
      text = await completeText(
        {
          functionId,
          system:
            "You write warm, elegant greeting-card wishes for Project Joy. Return only the greeting itself: 2 to 5 short lines, no quotes, no explanations, no hashtags, no mention of tools or technology.",
          user: `Write a greeting in ${languageNames[data.language] ?? "English"} based on these keywords: ${data.keywords.join(", ")}.${
            data.occasion ? ` Occasion: ${data.occasion}.` : ""
          }`,
        },
        ["gemini_25_flash", "replicate_gemini_25_flash", "rw_gemini_3_flash", "rw_gemini_31_flash_lite"],
      );
    } catch (e) {
      // Waiting for a writing engine is not a failure: the queue keeps the request.
      const { isQueueSignal } = await import("@/lib/admin/generators/failover");
      if (isQueueSignal(e)) throw e;
      const { TextEngineError } = await import("@/lib/ai/text-engine.server");
      if (e instanceof TextEngineError) {
        return fail(e.category, {
          providerCalled: e.category !== "not_configured",
          responseReceived: e.status !== null,
          status: e.status,
          detail: e.message.slice(0, 300),
        });
      }
      return fail("provider_error", { providerCalled: true, reason: e instanceof Error ? e.name : "unknown" });
    }
    if (!text.trim()) return fail("empty_result", { providerCalled: true, responseReceived: true });
    log("completed", { providerCalled: true, responseReceived: true, length: text.length });
    return { ok: true, text };
  }

/** The queue's view of one run. */
export async function composeGreetingJob(input: unknown, ownerId: string): Promise<JobOutcome> {
  const result = await composeGreeting(input as GreetingComposeInput, { userId: ownerId });
  if (result.ok) return { status: "completed", result };
  const code = result.errorMessage ?? "provider_error";
  return { status: code === "not_configured" ? "unavailable" : "failed", code, result };
}

/** The customer's answer for a stored job. */
export function greetingFromJob(view: JobView): GreetingComposeResult {
  if (view.status === "waiting" || view.status === "submitting") {
    return { ok: false, text: "", queued: { jobId: view.jobId } };
  }
  const stored = view.result as { ok?: unknown; text?: unknown; errorMessage?: unknown } | null;
  if (stored && typeof stored.ok === "boolean") {
    return {
      ok: stored.ok,
      jobId: view.jobId,
      text: typeof stored.text === "string" ? stored.text : "",
      ...(typeof stored.errorMessage === "string" ? { errorMessage: stored.errorMessage as GreetingComposeError } : {}),
    };
  }
  return { ok: false, text: "", errorMessage: "provider_error" };
}
