// Central processing of one marking record (stage 2, order 29). One path for provider-based and
// independent marking:
//   claim (one worker per record) -> inspect the file -> credit markings that are verifiably there
//   -> apply only the missing required ones -> verify each -> record duration, cost, results, errors.
// A channel counts only after its verification; an engine that is unavailable is reported, never
// simulated. Processing is locked off in the database until the owner authorizes activation, and
// no product calls this yet (order 30).
import { EngineNotStartedError, engineOrder, type MarkingEngine, type MarkingFile } from "./engines";
import { inspectFile, type FileInspection } from "./inspect";
import { CHANNELS, disclosureFor, publicMarkingClaims, type Channel, type MarkingResults } from "./model";
import { assessProviderMarking, providerMarkingProfile } from "./providers";
import { claimMarking, finishMarking, readMarkingRecord, readMarkingSettings, reportProcessing, type FinishStatus } from "./records.server";
import { MARKING_ENGINES } from "./registry";

export interface ProcessInput {
  recordId: string;
  // The file the record's output_ref names, as it is stored now.
  file: MarkingFile;
  // Defaults to the registered engines.
  engines?: readonly MarkingEngine[];
}

export interface ProcessStep {
  channel: Channel;
  engine: string | null;
  result: "existing" | "applied" | "unavailable" | "refused" | "not_verified" | "error";
  reason: string | null;
  ms: number;
}

export interface ProcessOutcome {
  //  disabled — processing is switched off; nothing was claimed or changed
  //  skipped  — the record needs no work or another worker holds it
  status: "disabled" | "skipped" | FinishStatus;
  // The marked file, only when something was applied and verified. The caller stores it.
  file: MarkingFile | null;
  results: MarkingResults;
  steps: ProcessStep[];
  durationMs: number;
}

const brief = (i: FileInspection): Record<string, unknown> => ({
  format: i.format, size: i.size,
  credentials: { state: i.credentials.state, reasons: i.credentials.reasons, signer: i.credentials.signer, indicatesAi: i.credentials.indicatesAi, trust: i.credentials.trust },
  watermark: i.watermark,
});

export async function processMarking(input: ProcessInput): Promise<ProcessOutcome> {
  const started = Date.now();
  const none = (status: "disabled" | "skipped"): ProcessOutcome => ({ status, file: null, results: {}, steps: [], durationMs: Date.now() - started });

  const settings = await readMarkingSettings();
  if (!settings.processingEnabled) return none("disabled");
  const record = await readMarkingRecord(input.recordId);
  if (!record || record.outcome !== "mark") return none("skipped");
  const token = await claimMarking(record.id);
  if (!token) return none("skipped");

  const engines = input.engines ?? MARKING_ENGINES;
  const steps: ProcessStep[] = [];
  let results: MarkingResults = {};
  let current = input.file;
  let changed = false;
  let cost = null as { amount: number; currency: string } | null;
  let before: FileInspection | null = null;
  let after: FileInspection | null = null;
  let failure: string | null = null;

  try {
    before = await inspectFile(current.bytes);
    let inspection = before;
    const claims = publicMarkingClaims({ disclosure: disclosureFor(record), ruleVersion: record.ruleVersion }, new Date());
    const decision: Record<Channel, string> = { visible: record.visible, watermark: record.watermark, credentials: record.credentials };

    for (const channel of CHANNELS) {
      if (decision[channel] !== "required") continue;
      const t0 = Date.now();
      const step = (engine: string | null, result: ProcessStep["result"], reason: string | null = null): void => {
        steps.push({ channel, engine, result, reason, ms: Date.now() - t0 });
      };

      // A machine-readable marking that is verifiably in the file is kept and not applied again.
      if (channel === "credentials" && inspection.credentials.state === "valid" && inspection.credentials.indicatesAi) {
        results.credentials = { verified: true, by: "existing", engine: "c2pa.inspection" };
        step("c2pa.inspection", "existing");
        continue;
      }

      const fitting = engineOrder(engines, channel, inspection.media, record.provider).filter((e) => e.formats.includes(inspection.format));
      const usable = fitting.filter((e) => e.availability().available);
      if (usable.length === 0) {
        const state = fitting[0]?.availability();
        step(fitting[0]?.id ?? null, "unavailable", state && !state.available ? state.reason : "no_engine_for_this_format");
        continue;
      }
      if (!claims) { step(null, "refused", "no_disclosure"); continue; }

      for (const [index, engine] of usable.entries()) {
        try {
          const out = await engine.apply(current, claims);
          if (out.cost) cost = { amount: (cost?.amount ?? 0) + out.cost.amount, currency: out.cost.currency };
          const check = await engine.verify(out.file, { before: current });
          if (!check.verified) { step(engine.id, "not_verified"); break; }
          current = out.file;
          changed = true;
          results[channel] = { verified: true, by: engine.source, engine: engine.id };
          step(engine.id, "applied");
          if (engine.alters) inspection = await inspectFile(current.bytes);
          break;
        } catch (error) {
          // Only an engine that never started may be followed by the next one: no second charge.
          if (error instanceof EngineNotStartedError) {
            step(engine.id, "unavailable", error.message.slice(0, 80) || "not_started");
            if (index < usable.length - 1) continue;
            break;
          }
          console.error("Content marking: an engine failed.", engine.id, error instanceof Error ? error.message : "error");
          step(engine.id, "error", error instanceof Error ? error.message.slice(0, 80) : "error");
          break;
        }
      }
    }

    // Valid credentials that were in the file must still be valid in the result. Rewriting a
    // picture drops them, and without a signing engine they cannot be carried forward: the
    // original file is kept and nothing is reported as applied.
    after = changed ? await inspectFile(current.bytes) : before;
    if (changed && before.credentials.state === "valid" && after.credentials.state !== "valid") {
      current = input.file;
      changed = false;
      results = {};
      failure = "would_remove_verified_credentials";
    }
  } catch (error) {
    console.error("Content marking: processing failed.", error instanceof Error ? error.message : "error");
    current = input.file;
    changed = false;
    results = {};
    failure = "processing_error";
  }

  const problems = steps.filter((s) => s.result !== "existing" && s.result !== "applied").map((s) => `${s.channel}:${s.reason ?? s.result}`);
  if (!failure && Object.keys(results).length === 0 && problems.length > 0) failure = problems.join(",");
  const durationMs = Date.now() - started;
  const profile = before ? providerMarkingProfile(record.provider, record.generator, before.format) : null;
  await reportProcessing(record.id, token, {
    durationMs, cost,
    detail: {
      steps, errors: failure ? [failure] : problems,
      inspection: before ? brief(before) : null,
      result_inspection: changed && after ? brief(after) : null,
      provider_marking: before && profile ? assessProviderMarking(profile, before.credentials).state : null,
    },
  });
  const status = await finishMarking(record.id, token, failure ? { ok: false, reason: failure } : { ok: true, results });
  return { status, file: changed && (status === "verified" || status === "applied") ? current : null, results, steps, durationMs };
}

// Inspects a provider's file and compares it with what that provider or model says it embeds.
// Read-only: for the adapters of order 30, which then store it with registerInspection.
export async function inspectProviderFile(bytes: Uint8Array, provider: string | null, generator: string | null) {
  const inspection = await inspectFile(bytes);
  const profile = providerMarkingProfile(provider, generator, inspection.format);
  const assessment = assessProviderMarking(profile, inspection.credentials);
  return { inspection, profile, assessment, summary: { ...brief(inspection), provider_marking: assessment.state, layers: { credentials: assessment.credentials, watermark: assessment.watermark } } };
}
