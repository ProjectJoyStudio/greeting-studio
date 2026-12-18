// Central processing of one marking record (orders 29 and 30). One path for provider-based and
// independent marking, and for files held in memory as well as files that stay in storage:
//   claim (one worker per record) -> inspect the file -> credit markings that are verifiably there
//   -> apply only the missing required ones -> verify each -> save the marked copy as a new object
//   -> record duration, cost, results, errors.
// A channel counts only after its verification; an engine that is unavailable is reported, never
// simulated. The original file is never replaced. Processing is locked off in the database until
// the owner authorizes activation; products reach this only through products.server.ts.
import { EngineNotStartedError, engineOrder, type MarkingEngine, type MarkingFile, type StoredMarkingFile } from "./engines";
import { inspectFile, type FileInspection } from "./inspect";
import { CHANNELS, disclosureFor, publicMarkingClaims, type Channel, type MarkingResults } from "./model";
import { assessProviderMarking, providerMarkingProfile } from "./providers";
import {
  claimMarking, finishMarking, readMarkingRecord, readMarkingSettings, reportProcessing, saveMarkedCopy,
  type FinishStatus, type MarkedCopy,
} from "./records.server";
import { configuredEngines } from "./config.server";
import { inspectStoredFile } from "./worker.server";

type Subject = MarkingFile | StoredMarkingFile;
const isStored = (file: Subject): file is StoredMarkingFile => "key" in file;
const inspect = (file: Subject): Promise<FileInspection> => (isStored(file) ? inspectStoredFile(file) : inspectFile(file.bytes));

export interface ProcessInput {
  recordId: string;
  // The file the record's output_ref names, as it is stored now: either its bytes ...
  file?: MarkingFile;
  // ... or, for a file too large for the web server's memory, its place in private storage.
  stored?: StoredMarkingFile;
  // Defaults to the registered engines.
  engines?: readonly MarkingEngine[];
  // Stores the marked result as a NEW object and answers where it is. Called once, after every
  // applied marking verified and before the record is finished. Without it nothing is applied.
  save?: (result: Subject, results: MarkingResults) => Promise<MarkedCopy>;
  // Files in storage only: the new object step N may be written to. The intent to write it is
  // recorded before the name is answered, so no object exists that the ledger does not know.
  targetKey?: (step: number) => Promise<string>;
  // Files in storage only: removes a step's object that did not become the result.
  discard?: (key: string) => Promise<unknown>;
  // False = engines that charge per file are not used (order 30.3: a historical file outside a
  // batch approved with a cost limit). Default: every available engine may be used.
  allowPaid?: boolean;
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
  // The marked file's bytes, only for a file given as bytes and only when something was applied and verified.
  file: MarkingFile | null;
  // Where the marked copy was saved, only when something was applied, verified and saved.
  marked: MarkedCopy | null;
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
  const none = (status: "disabled" | "skipped"): ProcessOutcome => ({ status, file: null, marked: null, results: {}, steps: [], durationMs: Date.now() - started });
  const original: Subject | undefined = input.stored ?? input.file;
  const targetKey = input.targetKey;
  if (!original || (isStored(original) && !targetKey)) return none("skipped");

  const settings = await readMarkingSettings();
  if (!settings.processingEnabled) return none("disabled");
  const record = await readMarkingRecord(input.recordId);
  if (!record || record.outcome !== "mark") return none("skipped");
  const token = await claimMarking(record.id);
  if (!token) return none("skipped");

  // The registered engines, in the primary and backup order saved in the administration (order 31).
  const engines = input.engines ?? (await configuredEngines());
  const steps: ProcessStep[] = [];
  // Objects written to storage by this run; all but the final result are removed again.
  const written: string[] = [];
  let results: MarkingResults = {};
  let current: Subject = original;
  let changed = false;
  let cost = null as { amount: number; currency: string } | null;
  let before: FileInspection | null = null;
  let after: FileInspection | null = null;
  let failure: string | null = null;
  let marked: MarkedCopy | null = null;

  try {
    before = await inspect(current);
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

      const inStorage = isStored(current);
      const fitting = engineOrder(engines, channel, inspection.media, record.provider)
        .filter((e) => e.formats.includes(inspection.format) && (!inStorage || !!e.stored));
      const available = fitting.filter((e) => e.availability().available);
      const usable = input.allowPaid === false ? available.filter((e) => e.paid !== true) : available;
      if (usable.length === 0 && available.length > 0) {
        // Only engines that charge could do this, and paid processing was not approved for the file.
        step(available[0]?.id ?? null, "refused", "paid_processing_not_approved");
        continue;
      }
      if (usable.length === 0) {
        const state = fitting[0]?.availability();
        step(fitting[0]?.id ?? null, "unavailable", state && !state.available ? state.reason : inStorage ? "no_engine_for_files_in_storage" : "no_engine_for_this_format");
        continue;
      }
      if (!claims) { step(null, "refused", "no_disclosure"); continue; }

      for (const [index, engine] of usable.entries()) {
        try {
          let produced: Subject;
          let spent: { amount: number; currency: string } | undefined;
          let verified: boolean;
          if (isStored(current)) {
            if (!engine.stored || !targetKey) throw new EngineNotStartedError("not_for_files_in_storage");
            const target = await targetKey(written.length);
            written.push(target);
            const out = await engine.stored.apply(current, target, claims);
            produced = out.file;
            spent = out.cost;
            verified = (await engine.stored.verify(out.file)).verified;
          } else {
            const out = await engine.apply(current, claims);
            produced = out.file;
            spent = out.cost;
            verified = (await engine.verify(out.file, { before: current })).verified;
          }
          if (spent) cost = { amount: (cost?.amount ?? 0) + spent.amount, currency: spent.currency };
          if (!verified) { step(engine.id, "not_verified"); break; }
          current = produced;
          changed = true;
          results[channel] = { verified: true, by: engine.source, engine: engine.id };
          step(engine.id, "applied");
          if (engine.alters) inspection = await inspect(current);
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
    after = changed ? await inspect(current) : before;
    if (changed && before.credentials.state === "valid" && after.credentials.state !== "valid") failure = "would_remove_verified_credentials";
  } catch (error) {
    console.error("Content marking: processing failed.", error instanceof Error ? error.message : "error");
    failure = error instanceof EngineNotStartedError ? `inspection_unavailable:${error.message.slice(0, 60)}` : "processing_error";
  }

  // The marked copy is saved as a new object before the record may finish: a record is never
  // "applied" or "verified" for a file that exists nowhere.
  if (changed && !failure) {
    try {
      if (!input.save) throw new Error("no_save_target");
      const copy = await input.save(current, results);
      if (!(await saveMarkedCopy(record.id, token, copy))) throw new Error("lease_lost");
      marked = copy;
    } catch (error) {
      console.error("Content marking: the marked copy could not be saved.", error instanceof Error ? error.message : "error");
      failure = "marked_copy_not_saved";
    }
  }
  if (failure) {
    current = original;
    changed = false;
    results = {};
    marked = null;
  }
  if (input.discard) {
    const keep = changed && isStored(current) ? current.key : null;
    for (const key of written) {
      if (key !== keep) await input.discard(key).catch(() => undefined);
    }
  }

  const problems = steps.filter((s) => s.result !== "existing" && s.result !== "applied").map((s) => `${s.channel}:${s.reason ?? s.result}`);
  if (!failure && Object.keys(results).length === 0 && problems.length > 0) failure = problems.join(",");
  const durationMs = Date.now() - started;
  const profile = before ? providerMarkingProfile(record.provider, record.generator, before.format) : null;
  await reportProcessing(record.id, token, {
    durationMs, cost,
    detail: {
      steps, errors: failure ? [failure] : problems,
      mode: isStored(original) ? "storage" : "memory",
      inspection: before ? brief(before) : null,
      result_inspection: changed && after ? brief(after) : null,
      provider_marking: before && profile ? assessProviderMarking(profile, before.credentials).state : null,
    },
  });
  const status = await finishMarking(record.id, token, failure ? { ok: false, reason: failure } : { ok: true, results });
  const done = changed && (status === "verified" || status === "applied");
  return { status, file: done && !isStored(current) ? current : null, marked: done ? marked : null, results, steps, durationMs };
}

// Inspects a provider's file and compares it with what that provider or model says it embeds.
// Read-only: for provider adapters, which then store it with registerInspection.
export async function inspectProviderFile(bytes: Uint8Array, provider: string | null, generator: string | null) {
  const inspection = await inspectFile(bytes);
  const profile = providerMarkingProfile(provider, generator, inspection.format);
  const assessment = assessProviderMarking(profile, inspection.credentials);
  return { inspection, profile, assessment, summary: { ...brief(inspection), provider_marking: assessment.state, layers: { credentials: assessment.credentials, watermark: assessment.watermark } } };
}
