// ---------------------------------------------------------------------------
// Project Joy — provider-independent writing engine.
//
// The business logic asks for text; this layer decides which engine serves the
// request, following the Admin -> Generators settings. Lovable AI and the
// Replicate backup implement the very same internal interface, so a page never
// depends on one provider. Only an engine of the provider "Lovable AI" reads
// LOVABLE_API_KEY; Replicate and Runware engines use their own credentials.
// ---------------------------------------------------------------------------

import {
  customGeneratorsFor,
  generatorOrder,
  resolveGenerator,
  withGeneratorSlot,
} from "@/lib/admin/generators/runtime.server";
import { attemptJobKey, jobKeyOf, mayFailover } from "@/lib/admin/generators/failover";

export interface TextRequest {
  /** Registry function id, e.g. "greeting_cards.prompt_translation". */
  functionId: string;
  system: string;
  user: string;
  /** The product record this text belongs to, when it has one. */
  jobId?: string;
  /** Who asks (user, order, book); kept for diagnostics, never an identity. */
  scope?: string;
  /** Receives what the provider itself reported for the request (tokens, cost), when it reports anything. */
  onUsage?: (usage: TextUsage) => void;
}

/** Figures a provider reported; a field it did not report is absent. */
export interface TextUsage { tokensIn?: number; tokensOut?: number; cost?: number }

/** Why a writing engine could not answer; lets a screen show its own message. */
export type TextFailure =
  | "not_configured"
  | "model_unavailable"
  | "rate_limited"
  | "credits"
  | "rejected"
  | "provider_error"
  | "network"
  | "empty_result";

export class TextEngineError extends Error {
  category: TextFailure;
  status: number | null;
  constructor(category: TextFailure, message: string, status: number | null = null) {
    super(message);
    this.name = "TextEngineError";
    this.category = category;
    this.status = status;
  }
}

function failureOf(status: number, body: string): TextFailure {
  const modelProblem = /model/i.test(body)
    && /(not[ _]found|unknown|unsupported|unavailable|retired|deprecated|does not exist|invalid)/i.test(body);
  if (status === 429) return "rate_limited";
  if (status === 402) return "credits";
  if (modelProblem || status === 404 || status === 410) return "model_unavailable";
  return status >= 500 ? "provider_error" : "rejected";
}

async function viaLovable(model: string, req: TextRequest): Promise<string> {
  const key = process.env["LOVABLE_API_KEY"];
  if (!key) throw new TextEngineError("not_configured", "No writing credential configured.");
  let res: Response;
  try {
    res = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: req.system },
          { role: "user", content: req.user },
        ],
      }),
    });
  } catch (err) {
    throw new TextEngineError("network", err instanceof Error ? err.name : "network");
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new TextEngineError(failureOf(res.status, body), `Writing service responded ${res.status}. ${body.slice(0, 300)}`, res.status);
  }
  const json = (await res.json().catch(() => null)) as {
    choices?: { message?: { content?: string } }[];
    usage?: { prompt_tokens?: unknown; completion_tokens?: unknown; cost?: unknown };
  } | null;
  if (!json) throw new TextEngineError("provider_error", "Writing service sent an unreadable answer.", res.status);
  const text = json.choices?.[0]?.message?.content?.trim();
  if (!text) throw new TextEngineError("empty_result", "Writing service returned no text.", res.status);
  if (req.onUsage && json.usage) {
    const whole = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined);
    const tokensIn = whole(json.usage.prompt_tokens);
    const tokensOut = whole(json.usage.completion_tokens);
    const cost = whole(json.usage.cost);
    req.onUsage({ ...(tokensIn === undefined ? {} : { tokensIn }), ...(tokensOut === undefined ? {} : { tokensOut }), ...(cost === undefined ? {} : { cost }) });
  }
  return text;
}

async function viaReplicate(model: string, req: TextRequest): Promise<string> {
  const { runReplicate, joinOutput } = await import("@/lib/replicate/run.server");
  const output = await runReplicate(model, {
    prompt: req.user,
    system_instruction: req.system,
    temperature: 1,
  });
  const text = joinOutput(output).trim();
  if (!text) throw new Error("Backup writing service returned no text.");
  return text;
}

/** Runware writing engines receive the very same instructions. */
async function viaRunware(generatorKey: string, req: TextRequest, air?: string): Promise<string> {
  const { runwareGenerateText } = await import("@/lib/runware/runware.server");
  return runwareGenerateText({ generatorKey, air, system: req.system, user: req.user });
}


/**
 * Writes text with the engine an administrator selected. The backup is used
 * only after a real technical failure of the engine before it, and each engine
 * is asked at most once per request — no duplicate paid calls.
 */
export async function completeText(
  req: TextRequest,
  candidates: string[],
  /**
   * Engines whose existing call is kept exactly as it was (for example a
   * streamed one); every other engine goes through the shared adapters.
   */
  own: Record<string, () => Promise<string>> = {},
): Promise<string> {
  // Models an administrator added for this function join the built-in ones;
  // the saved routing still decides which of them runs.
  const added = await customGeneratorsFor(req.functionId);
  const order = await generatorOrder(req.functionId, [...candidates, ...added.map((r) => r.key)]);
  let lastError: unknown = null;
  // One logical request, one identity — the same for every engine and retry.
  const jobKey = req.jobId
    ? jobKeyOf(req.functionId, req.jobId)
    : attemptJobKey(req.functionId);

  for (const key of order) {
    const generator = await resolveGenerator(key);
    if (!generator) continue;
    const isAdded = added.some((r) => r.key === key);
    try {
      return await withGeneratorSlot(key, () => {
        const kept = own[key];
        if (kept) return kept();
        if (generator.provider === "Runware") return viaRunware(key, req, isAdded ? generator.model : undefined);
        if (generator.provider === "Replicate") return viaReplicate(generator.model, req);
        return viaLovable(generator.model, req);
      }, { functionId: req.functionId, jobKey });

    } catch (err) {
      lastError = err;
      console.error(`Text engine "${key}" failed for ${req.functionId}:`, err);
      // Another engine follows only when this one certainly did not take the work.
      if (!mayFailover(err)) break;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new TextEngineError("not_configured", "No writing engine is switched on for this function.");
}
