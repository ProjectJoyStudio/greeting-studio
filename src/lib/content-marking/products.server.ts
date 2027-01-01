// Stage 3 (order 30): the one door between the products and the marking system.
//   noteContentOperation — a product reports a real server-side generation, edit or composition
//   openReleaseGate / releaseStoredFile — a product asks before a finished file leaves
//   prepareMarkedFile — marks one finished file when processing is switched on
// Rules that hold here and nowhere else:
//   * While processing and enforcement are both off (locked in the database), a release costs one
//     settings read and changes nothing; no worker, engine or storage write is touched.
//   * Reporting an operation never interrupts the product: a failure is logged, not thrown.
//   * The original file is never replaced. A marked copy is a new object next to it, in private
//     R2 with the usual verified placement and B2 copy; it is never used as editing material, so
//     an icon is never drawn twice and markings are never stacked.
//   * Content without a recorded origin (existing customer content, ordinary uploads) is never
//     labelled, never blocked and never reprocessed.
// Order 30.1:
//   * An operation whose origin record cannot be written is kept as a failure and recorded again
//     later; until then the item is "recording failed", never ordinary unknown content.
//   * A finished file gets its durable background job when it is saved (`final`), and a release
//     that finds a missing marking writes the job too. Jobs run only when scheduling is on.
//   * Every object written is in the marked-copy ledger first, with its original, owner and
//     project; a verified copy of the same file for the same requirements is used again.
// Order 30.2:
//   * A part of a composed page (`use: "component"`, Memory Book backgrounds and decorations)
//     keeps its machine-readable markings but gets no visible icon of its own: the page carries
//     the disclosure. The same file handed out by itself is decided separately, with the icon.
//   * An item that looks like content without AI origin is checked against the product's own
//     generation record (expected.server.ts): a generator's work whose origin record AND failure
//     record were both lost is recorded again, or held under enforcement until it is.
//   * A held file is answered with the kind of hold (hold.ts), for a clear customer message.
//   * A release never promotes backlog jobs by itself: only an explicit request for one file does.
// Order 32:
//   * The icon appearance and the stricter rules saved in the administration are read with every
//     release gate and every marking run (policy.server.ts) and passed on from here; settings
//     that cannot be read hold the file instead of being guessed.
//   * A marking whose outside operation ended without a clear answer is never started again by
//     itself: the record waits for an administrator's retry (UNCERTAIN_OUTCOME).
// Order 30.3:
//   * Whether a job is historical is decided from the content's stored generation records (the
//     database does it when the job is written), never from when the file was first asked for.
//   * Website design files and decorations are covered by the same protection against lost
//     origin records, also where they are used without a file being released.
import { backupToReserve, recordPrimary, writePlacement } from "@/lib/storage/backup.server";
import { R2_BUCKET_MARKER, signedCustomerUrl } from "@/lib/storage/customer-files.server";
import { storageFor } from "@/lib/storage/registry.server";
import type { StoredMarkingFile } from "./engines";
import { mediaOfFormat, sniffFormat } from "./formats";
import { activateCopy, discardCopy, findReusableCopy, noteCopyIntent, requirementOf, type CopySource } from "./copies.server";
import { designOperationIndex, expectedOperations, hasGenerationRecord } from "./expected.server";
import { classifyHold, type HoldKind } from "./hold";
import { enqueueMarkingJob, readJobState, type JobFile } from "./jobs.server";
import { aiInvolved, decideMarking, disclosureFor, needsVisibleDisclosure, type Disclosure, type MarkingResults, type Purpose } from "./model";
import { DEFAULT_MARK_LOOK, type MarkLook } from "./icon";
import { readMarkLook, readMarkingPolicy, type MarkingPolicy } from "./policy.server";
import { UNCERTAIN_OUTCOME, processMarking } from "./process.server";
import {
  checkRelease, claimMarking, decideAndRecord, finishMarking, missingOperations, noteProvenanceFailure, readMarkingRecord, readMarkingSettings,
  readProvenance, readProvenanceMany, recordContentOperation, recordedContentRefs, recoverProvenance, reopenMarkingRecord, reportProcessing, saveMarkedCopy,
  type ContentKey, type MarkedCopy, type MarkingRecordRow, type MarkingSettings, type OperationInput, type ReleaseCheck,
} from "./records.server";
import { WORKER_MAX_BYTES } from "./worker.server";

export type { ContentKey };

export interface ContentFile {
  bucket: string;
  path: string;
}

export interface ReleaseItem {
  // The content item, exactly as it was named when its operations were reported.
  key: ContentKey;
  // The finished file as the product records it.
  file: ContentFile;
  // When the product created the item, if it knows: tells earlier content from new content that
  // has no origin record. Never changes whether a file is released.
  createdAt?: string | null;
  // "component" = the file is shown as a part of a composed page that carries the visible
  // disclosure itself (a Memory Book page). Default: the file is handed out by itself.
  use?: "standalone" | "component";
}

// What is known about where an item comes from:
//   recorded         — an origin record exists (AI, edited, mixed or proven original)
//   unknown          — an origin record exists and says "unknown" (an ordinary upload)
//   legacy           — no record, and the item was created before origin recording began
//   none             — no record (the product reports nothing for it, or its age is not known)
//   recording_failed — the product reported an operation but the record could not be written
//   not_checked      — marking is switched off; nothing was looked up
export type ProvenanceState = "recorded" | "unknown" | "legacy" | "none" | "recording_failed" | "not_checked";

export interface ReleaseAnswer {
  allowed: boolean;
  reason: string;
  // The file to hand out: the marked copy when one is recorded, otherwise the product's own file.
  file: ContentFile;
  // True when `file` is a marked copy. Sign it with signMarkedCopy, not with the product's signer.
  marked: boolean;
  // Checksum and size of the marked copy, for paths that verify what they deliver.
  sha256: string | null;
  size: number | null;
  provenance: ProvenanceState;
  // Why the file is held, for the customer's message; null when it is released.
  hold: HoldKind | null;
}

// A record is processed again after a failure at most this many times, each time on a release request.
const MAX_ATTEMPTS = 5;
// A part of a composed page is decided separately from the same file handed out by itself.
const outputRef = (file: ContentFile, use?: ReleaseItem["use"]): string => `${use === "component" ? "component:" : ""}${file.bucket}:${file.path}`.slice(0, 500);
const describe = (error: unknown): string => (error instanceof Error ? error.message : "error");

// Reports one real server-side operation. Never throws: the product's own work is already done.
// `final` names the finished file this operation produced, when it produced one: its background
// marking job is written at once (jobs run only when scheduling is switched on).
// When the record cannot be written the operation is kept as a failure, so an item a generator
// made never silently becomes unrestricted unknown content.
export async function noteContentOperation(input: OperationInput & { final?: ContentFile }): Promise<void> {
  const { final, ...operation } = input;
  try {
    await recordContentOperation(operation);
  } catch (error) {
    console.error("Content marking: an operation could not be recorded.", input.product, input.kind, describe(error));
    try {
      await noteProvenanceFailure(operation, describe(error));
    } catch (second) {
      // Nothing more can be written now. The line below is the only trace; see the limitations.
      console.error("Content marking: PROVENANCE LOST, the failed operation could not be kept either.", input.product, input.contentRef, input.operationKey, describe(second));
    }
  }
  if (final) {
    // Saved in this very call: when neither the record nor its failure could be written, this
    // moment is still the content's creation date.
    await enqueueMarkingJob({ key: { product: input.product, contentRef: input.contentRef }, file: final, userId: input.userId ?? null, projectId: input.projectId ?? null, createdAt: new Date().toISOString() }, true);
  }
}

// Writes the background jobs of several finished files at once (a finished Memory Book). Only
// files whose item has an origin record, or a failed one, get a job: material without a record
// needs no marking, and a book can hold hundreds of family photos. Never throws.
export async function queueFinishedFiles(items: readonly JobFile[]): Promise<void> {
  try {
    const known = await recordedContentRefs(items.map((i) => i.key));
    for (const item of items) {
      if (known.has(`${item.key.product}\n${item.key.contentRef}`)) await enqueueMarkingJob(item, true);
    }
  } catch (error) {
    console.error("Content marking: background jobs could not be written.", describe(error));
  }
}

// ---- Origin that the product's own records prove (order 30.2) --------------------------------------

//   nothing    — the product's records prove no generator operation that is missing from the history
//   recorded   — missing operations were recorded now; decide again
//   unresolved — the product's records prove a generator operation, or could not be read, and
//                the origin record still could not be written: the item is not unknown content
export type EstablishedProvenance = "nothing" | "recorded" | "unresolved";

export async function establishProvenance(key: ContentKey, recordingSince: string | null): Promise<EstablishedProvenance> {
  let missing: OperationInput[];
  try {
    const expected = await expectedOperations(key, recordingSince);
    if (expected.length === 0) return "nothing";
    const absent = new Set(await missingOperations(expected.map((e) => e.operationKey)));
    missing = expected.filter((e) => absent.has(e.operationKey));
    if (missing.length === 0) return "nothing";
  } catch (error) {
    console.error("Content marking: the product's generation record could not be checked.", key.product, describe(error));
    return "unresolved";
  }
  let failed = false;
  for (const operation of missing) {
    try {
      await recordContentOperation(operation);
    } catch (error) {
      failed = true;
      console.error("Content marking: an operation proven by the product's record could not be recorded.", key.product, operation.kind, describe(error));
      await noteProvenanceFailure(operation, describe(error)).catch(() => undefined);
    }
  }
  return failed ? "unresolved" : "recorded";
}

// Items whose origin record is missing although the product keeps a generation record for them
// (order 30.3): the product's record is asked and what it proves is recorded. For places that
// use shared design material without releasing a file (a website theme being published, the
// pages of a Memory Book being composed). Only items without any origin record are looked up;
// nothing is labelled without the product's own evidence. Never throws; answers the items that
// stay unresolved.
export async function confirmGeneratedOrigins(keys: readonly ContentKey[], limit = 40): Promise<ContentKey[]> {
  const unresolved: ContentKey[] = [];
  try {
    const candidates = keys.filter(hasGenerationRecord);
    if (candidates.length === 0) return unresolved;
    const known = await recordedContentRefs(candidates);
    const open = candidates.filter((k) => !known.has(`${k.product}\n${k.contentRef}`)).slice(0, limit);
    if (open.length === 0) return unresolved;
    const { recordingSince } = await readMarkingSettings();
    for (const key of open) {
      if ((await establishProvenance(key, recordingSince)) === "unresolved") unresolved.push(key);
    }
  } catch (error) {
    console.error("Content marking: generated origins could not be confirmed.", describe(error));
  }
  return unresolved;
}

// The same for the design material itself, without waiting for someone to use it: the website
// design files and decorations the product's records say a generator made, or that were edited
// from one, whose operation is missing from the history. Bounded; for the background run.
export async function recoverDesignProvenance(limit = 20): Promise<{ checked: number; recorded: number; unresolved: number }> {
  const summary = { checked: 0, recorded: 0, unresolved: 0 };
  const { recordingSince } = await readMarkingSettings();
  const index = await designOperationIndex(recordingSince, 400);
  if (index.length === 0) return summary;
  const absent = new Set<string>();
  for (let i = 0; i < index.length; i += 100) {
    for (const key of await missingOperations(index.slice(i, i + 100).map((e) => e.operationKey))) absent.add(key);
  }
  for (const entry of index) {
    if (!absent.has(entry.operationKey)) continue;
    if (summary.checked >= limit) break;
    summary.checked++;
    const state = await establishProvenance(entry.key, recordingSince);
    if (state === "recorded") summary.recorded++;
    else if (state === "unresolved") summary.unresolved++;
  }
  return summary;
}

// ---- The marked copy ----------------------------------------------------------------------------

// Verifies and registers a new object in private R2 exactly like other customer files: size and
// SHA-256 from storage itself, the primary placement, then the B2 copy.
async function registerMarkedCopy(key: string, expected: { sha256: string; size: number }): Promise<MarkedCopy> {
  const primary = storageFor("primary");
  if (!primary) throw new Error("r2_not_configured");
  const info = await primary.head(key);
  if (!info || info.sizeBytes !== expected.size) throw new Error("r2_write_unverified");
  if (!(await recordPrimary(key))) throw new Error("r2_record_failed");
  const stored = await primary.digest(key);
  if (stored.checksum !== expected.sha256 || stored.sizeBytes !== expected.size) throw new Error("r2_write_unverified");
  await writePlacement(key, primary.id, { role: "primary", status: "present", checksum: stored.checksum });
  // Reserve copy: failures are recorded with retry by the backup scheduler.
  try { await backupToReserve(key); } catch { /* recorded and retried */ }
  return { bucket: R2_BUCKET_MARKER, path: key, sha256: stored.checksum, size: stored.sizeBytes };
}

const sha256Of = async (bytes: Uint8Array): Promise<string> =>
  "sha256:" + Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as unknown as BufferSource)), (b) => b.toString(16).padStart(2, "0")).join("");

// What one marking run came to.
//   no_provenance  — the item has no origin record: nothing to mark
//   not_needed     — the decision asks for no marking (or for a review)
//   done           — the record is already finished, or cannot be worked on in its state
//   reused         — a verified copy of the same file for the same requirements was used again
//   processed      — the engines were run (the record says with what result)
//   exhausted      — the record has used up its attempts
//   not_markable   — the file is not in private R2, where marked copies are written
//   source_missing — the file is not in storage
//   storage_unavailable — the primary storage is not configured
//   uncertain      — an earlier outside operation ended without a clear answer; nothing is started
//                    again until an administrator asks for a retry
export type MarkingRun = "no_provenance" | "not_needed" | "done" | "reused" | "processed" | "exhausted" | "not_markable" | "source_missing" | "storage_unavailable" | "uncertain";

// Hands an existing verified copy to a record instead of marking the same file again.
async function reuseCopy(record: MarkingRecordRow, source: CopySource): Promise<boolean> {
  const found = await findReusableCopy(source, requirementOf(record));
  if (!found) return false;
  const token = await claimMarking(record.id);
  // Another process holds the record: it is being worked on, nothing is duplicated here.
  if (!token) return true;
  if (!(await saveMarkedCopy(record.id, token, found.copy))) return true;
  await reportProcessing(record.id, token, { durationMs: 0, cost: null, detail: { steps: [], errors: [], mode: "reused", reused_copy: found.copy.path } });
  await finishMarking(record.id, token, { ok: true, results: found.results });
  return true;
}

// Decides what the file needs and, when something must be applied, runs the engines once.
// `allowPaid: false` leaves out engines that charge per file (a historical file outside a batch
// approved with a cost limit, order 30.3).
// `policy`: the saved administrative settings when the caller has already read them for this
// very request; otherwise they are read here, now.
export async function runMarking(item: ReleaseItem, options: { allowPaid?: boolean; policy?: MarkingPolicy } = {}): Promise<MarkingRun> {
  const policy = options.policy ?? (await readMarkingPolicy());
  const paid = { look: policy.look, ...(options.allowPaid === false ? { allowPaid: false } : {}) };
  const decided = await decideAndRecord(item.key, outputRef(item.file, item.use), item.use === "component", policy);
  if (decided.status === "no_provenance" || !decided.recordId) return "no_provenance";
  if (decided.decision?.outcome !== "mark") return "not_needed";
  let status = decided.recordStatus ?? "pending";
  if (status === "verified" || status === "applied") {
    // A finished record whose marked copy storage reports as removed is marked again.
    if (!(await reopenMarkingRecord(decided.recordId))) return "done";
    status = "pending";
  }
  if (!["pending", "failed", "processing"].includes(status)) return "done";
  const record = await readMarkingRecord(decided.recordId);
  if (!record) return "done";
  if (record.attempts >= MAX_ATTEMPTS) return "exhausted";
  // Whether the outside operation of the last attempt finished is not known: running it again
  // could mark or charge twice. Only an administrator's retry clears this.
  if (record.status === "failed" && record.failureReason?.startsWith(UNCERTAIN_OUTCOME)) return "uncertain";
  // Marked copies are written only to private R2. A file in the earlier storage stays as it is.
  if (item.file.bucket !== R2_BUCKET_MARKER) {
    console.warn("Content marking: a file outside R2 cannot be marked.", item.key.product);
    return "not_markable";
  }
  const primary = storageFor("primary");
  if (!primary) return "storage_unavailable";
  const info = await primary.head(item.file.path);
  if (!info || info.sizeBytes <= 0) return "source_missing";

  const slash = item.file.path.lastIndexOf("/");
  const folder = item.file.path.slice(0, slash + 1);
  const name = item.file.path.slice(slash + 1);
  const extension = /\.[a-z0-9]{2,5}$/i.exec(name)?.[0].toLowerCase() ?? "";
  // A new name for every run: nothing existing is ever overwritten.
  const run = crypto.randomUUID().slice(0, 8);
  const markedKey = (part: string): string => `${folder}marked-${decided.recordId}-${run}${part}${extension}`;
  const fallbackType = info.contentType || "application/octet-stream";
  // The intent is in the ledger before an object is written, with the original it belongs to.
  const intend = async (source: CopySource, key: string): Promise<string> => {
    await noteCopyIntent(record, source, { bucket: R2_BUCKET_MARKER, path: key });
    return key;
  };
  const confirm = async (copy: MarkedCopy, results: MarkingResults): Promise<MarkedCopy> => {
    await activateCopy(copy, results);
    return copy;
  };

  if (info.sizeBytes <= WORKER_MAX_BYTES) {
    const bytes = await primary.getBytes(item.file.path);
    if (!bytes) return "source_missing";
    const source: CopySource = { bucket: item.file.bucket, path: item.file.path, sha256: await sha256Of(bytes) };
    if (await reuseCopy(record, source)) return "reused";
    await processMarking({
      ...paid,
      recordId: record.id,
      file: { bytes, contentType: fallbackType, media: mediaOfFormat(sniffFormat(bytes)) },
      save: async (result, results) => {
        if ("key" in result) throw new Error("unexpected_result");
        const key = await intend(source, markedKey(""));
        if (!(await primary.put(key, result.bytes as unknown as BodyInit, result.contentType))) throw new Error("r2_write_failed");
        return confirm(await registerMarkedCopy(key, { sha256: await sha256Of(result.bytes), size: result.bytes.byteLength }), results);
      },
    });
    return "processed";
  }

  // Too large for the web server's memory: the file stays in storage and the worker streams it.
  const digest = await primary.digest(item.file.path);
  const format = sniffFormat(await primary.readRange(item.file.path, 0, 4095));
  const stored: StoredMarkingFile = { key: item.file.path, sha256: digest.checksum, size: digest.sizeBytes, format, contentType: fallbackType, media: mediaOfFormat(format) };
  if (!stored.sha256 || stored.size !== info.sizeBytes) return "source_missing";
  const source: CopySource = { bucket: item.file.bucket, path: item.file.path, sha256: stored.sha256 };
  if (await reuseCopy(record, source)) return "reused";
  await processMarking({
    ...paid,
    recordId: record.id,
    stored,
    targetKey: (step) => intend(source, markedKey(`-${step + 1}`)),
    discard: async (key) => {
      if (await primary.deleteObject(key)) await discardCopy(R2_BUCKET_MARKER, key);
    },
    save: async (result, results) => {
      if (!("key" in result)) throw new Error("unexpected_result");
      return confirm(await registerMarkedCopy(result.key, { sha256: result.sha256, size: result.size }), results);
    },
  });
  return "processed";
}

// Marks one finished file now, when processing is switched on. Never throws; while processing is
// off this is one settings read. The original stays where it is whatever happens.
export async function prepareMarkedFile(item: ReleaseItem): Promise<void> {
  try {
    if (!(await readMarkingSettings()).processingEnabled) return;
    await runMarking(item);
  } catch (error) {
    console.error("Content marking: a file could not be prepared.", item.key.product, describe(error));
  }
}

// ---- Release ------------------------------------------------------------------------------------

export interface ReleaseGate {
  // False while processing and enforcement are both off: every file passes unchanged.
  active: boolean;
  // `process: false` only looks up what is recorded (lists, public viewing, packages of many
  // files); the default also marks the file first when processing is on.
  release(item: ReleaseItem, options?: { process?: boolean }): Promise<ReleaseAnswer>;
}

const pass = (item: ReleaseItem, reason: string, provenance: ProvenanceState = "not_checked"): ReleaseAnswer => ({ allowed: true, reason, file: item.file, marked: false, sha256: null, size: null, provenance, hold: null });
const hold = (item: ReleaseItem, reason: string, provenance: ProvenanceState = "not_checked", kind: HoldKind = "delayed"): ReleaseAnswer => ({ allowed: false, reason, file: item.file, marked: false, sha256: null, size: null, provenance, hold: kind });
// Which of the three customer messages a held file gets. Unknown facts count as a delay.
async function holdFor(item: ReleaseItem, check: ReleaseCheck): Promise<HoldKind> {
  try {
    const [record, job] = await Promise.all([check.recordId ? readMarkingRecord(check.recordId) : null, readJobState(item.key, item.file)]);
    return classifyHold({ reason: check.reason, exhausted: (record?.attempts ?? 0) >= MAX_ATTEMPTS, job });
  } catch {
    return "delayed";
  }
}
// A required marking is not there yet: the background job is written so it gets made.
const WAITING = new Set(["no_decision", "pending", "processing", "failed", "applied", "marked_file_missing"]);
const provenanceOf = (reason: string, origin: string | null): ProvenanceState =>
  reason === "provenance_recording_failed" ? "recording_failed"
  : reason === "legacy_content" ? "legacy"
  : reason === "no_provenance" ? "none"
  : reason === "check_failed" ? "not_checked"
  : origin === "unknown" ? "unknown" : "recorded";

// Reads the settings once and answers for any number of files. When the settings cannot be read
// nothing is released: whether enforcement is on is then unknown.
export async function openReleaseGate(): Promise<ReleaseGate> {
  let settings: MarkingSettings;
  try {
    settings = await readMarkingSettings();
  } catch {
    return { active: true, release: async (item) => hold(item, "check_failed", "not_checked", "delayed") };
  }
  if (!settings.enforced && !settings.processingEnabled) {
    return { active: false, release: async (item) => pass(item, "marking_off") };
  }
  // The saved rules and icon appearance, read now for this gate (never kept from an earlier
  // request). Unreadable settings hold the files: a stricter rule is never skipped by accident.
  let policy: MarkingPolicy;
  try {
    policy = await readMarkingPolicy();
  } catch {
    return { active: true, release: async (item) => (settings.enforced ? hold(item, "check_failed", "not_checked", "delayed") : pass(item, "check_failed_not_enforced")) };
  }
  return {
    active: true,
    async release(item, options) {
      const ref = outputRef(item.file, item.use);
      // An explicit request for this one file; lists, viewing and packages only look up.
      const asked = options?.process !== false;
      const prepare = async (): Promise<void> => {
        try {
          if (settings.processingEnabled && asked) await runMarking(item, { policy });
          else await decideAndRecord(item.key, ref, item.use === "component", policy);
        } catch (error) {
          // Unavailable engines, worker or storage never stop a release by themselves: the check below decides.
          console.error("Content marking: a file could not be prepared for release.", item.key.product, describe(error));
        }
      };
      await prepare();
      let check = await checkRelease(item.key, ref, item.createdAt, policy);
      if (check.reason === "provenance_recording_failed") {
        // Controlled recovery: record again what could not be recorded, then decide anew. Until
        // that succeeds the file is held when enforcement is on (the check answers so).
        try {
          if ((await recoverProvenance(item.key)).recovered > 0) {
            await prepare();
            check = await checkRelease(item.key, ref, item.createdAt, policy);
          }
        } catch (error) {
          console.error("Content marking: a failed origin record could not be recovered.", item.key.product, describe(error));
        }
      }
      // An item that looks like content without AI origin is compared with the product's own
      // generation record. Earlier content and items whose record could not be checked are left out.
      const looksPlain = !["check_failed", "legacy_content", "provenance_recording_failed"].includes(check.reason) && !(check.origin && aiInvolved(check.origin));
      if (looksPlain && hasGenerationRecord(item.key)) {
        const established = await establishProvenance(item.key, settings.recordingSince);
        if (established === "recorded") {
          await prepare();
          check = await checkRelease(item.key, ref, item.createdAt, policy);
        } else if (established === "unresolved") {
          // Never unrestricted unknown content: held under enforcement until the origin is recorded.
          return settings.enforced ? hold(item, "provenance_unresolved", "recording_failed", "delayed") : pass(item, "provenance_unresolved_not_enforced", "recording_failed");
        }
      }
      const provenance = provenanceOf(check.reason, check.origin);
      if (check.reason === "check_failed") return settings.enforced ? hold(item, "check_failed", provenance, "delayed") : pass(item, "check_failed_not_enforced", provenance);
      if (!check.complete && WAITING.has(check.reason)) await enqueueMarkingJob({ key: item.key, file: item.file, usage: item.use ?? "standalone", createdAt: item.createdAt ?? null }, false, asked);
      if (!check.allowed) return hold(item, check.reason, provenance, await holdFor(item, check));
      if (!check.marked) return pass(item, check.reason, provenance);
      return { allowed: true, reason: check.reason, file: { bucket: check.marked.bucket, path: check.marked.path }, marked: true, sha256: check.marked.sha256, size: check.marked.size, provenance, hold: null };
    },
  };
}

// Which of these items will carry the visible AI icon when released, for editor previews. Only
// the caller's own items and shared library items are answered. While marking is off: nothing,
// after one settings read. Decided by the same rules as a release (decideMarking); never throws.
// Order 32: the answer carries the icon appearance saved in the administration and, per item,
// what its disclosure says, so the preview shows the very icon the released file will carry.
export interface PreviewDisclosure {
  active: boolean;
  refs: string[];
  look: MarkLook;
  kinds: Record<string, Disclosure>;
}
export async function previewDisclosure(userId: string, keys: readonly ContentKey[]): Promise<PreviewDisclosure> {
  const off: PreviewDisclosure = { active: false, refs: [], look: DEFAULT_MARK_LOOK, kinds: {} };
  try {
    const settings = await readMarkingSettings();
    if (!settings.enforced && !settings.processingEnabled) return off;
    const look = await readMarkLook();
    const refs: string[] = [];
    const kinds: Record<string, Disclosure> = {};
    for (const key of keys) {
      const row = await readProvenance(key);
      if (!row || (row.userId && row.userId !== userId)) continue;
      const decision = decideMarking({ origin: row.origin, uncertain: row.uncertain, media: row.media, existing: row.existing });
      if (decision.visible === "required" || decision.visible === "present") {
        const ref = `${key.product}:${key.contentRef}`;
        refs.push(ref);
        kinds[ref] = disclosureFor(row);
      }
    }
    return { active: true, refs, look, kinds };
  } catch (error) {
    console.error("Content marking: preview disclosure could not be read.", describe(error));
    return off;
  }
}

// Which of these items carry the visible AI disclosure when shown by themselves, for a composed
// page that shows one disclosure for all its parts (order 30.2). Answers "product:contentRef".
// While marking is off: nothing, after one settings read. Throws when the records or the saved
// icon appearance cannot be read while marking is on: the caller must not show a page as if it
// held no AI content. `look` is the appearance of the page's one icon (order 32).
export async function disclosingContent(keys: readonly ContentKey[]): Promise<{ active: boolean; refs: Set<string>; purposes: Map<string, Purpose | null>; look: MarkLook }> {
  const settings = await readMarkingSettings();
  if (!settings.enforced && !settings.processingEnabled) return { active: false, refs: new Set(), purposes: new Map(), look: DEFAULT_MARK_LOOK };
  const look = await readMarkLook();
  const refs = new Set<string>();
  // The documented purpose of each recorded item (order 32.2), under the same names as `refs`.
  const purposes = new Map<string, Purpose | null>();
  const rows = await readProvenanceMany(keys);
  for (const key of keys) {
    const row = rows.get(`${key.product}\n${key.contentRef}`);
    if (row) purposes.set(`${key.product}:${key.contentRef}`, row.purpose);
    if (row && needsVisibleDisclosure({ origin: row.origin, uncertain: row.uncertain, media: row.media, existing: row.existing })) refs.add(`${key.product}:${key.contentRef}`);
  }
  return { active: true, refs, purposes, look };
}

// One file. See openReleaseGate for several.
export async function releaseStoredFile(item: ReleaseItem, options?: { process?: boolean }): Promise<ReleaseAnswer> {
  return (await openReleaseGate()).release(item, options);
}

// A short-lived private link to a marked copy.
export async function signMarkedCopy(file: ContentFile, seconds: number): Promise<string | null> {
  return file.bucket === R2_BUCKET_MARKER ? signedCustomerUrl(file.bucket, file.path, seconds) : null;
}

// The names products use for their items, in one place so reports and releases always agree.
export const contentKeys = {
  card: (cardId: string): ContentKey => ({ product: "create_card", contentRef: `card:${cardId}` }),
  // The card's film with music, named by its own stored file.
  cardFilm: (outputKey: string): ContentKey => ({ product: "create_card", contentRef: `card_mp4:${outputKey}`.slice(0, 500) }),
  liveImage: (imageId: string): ContentKey => ({ product: "live_card", contentRef: `image:${imageId}` }),
  liveAnimation: (animationId: string): ContentKey => ({ product: "live_card", contentRef: `animation:${animationId}` }),
  // The customer's own photos of a project: never recorded, so as a source they count as unknown.
  pvgPhotos: (projectId: string): ContentKey => ({ product: "pvg", contentRef: `photos:${projectId}` }),
  pvgScene: (sceneId: string): ContentKey => ({ product: "pvg", contentRef: `scene:${sceneId}` }),
  pvgVoice: (projectId: string): ContentKey => ({ product: "pvg", contentRef: `voice:${projectId}` }),
  pvgFilm: (videoId: string): ContentKey => ({ product: "pvg", contentRef: `film:${videoId}` }),
  music: (operationId: string): ContentKey => ({ product: "music", contentRef: `operation:${operationId}` }),
  // A track of the shared music library (recorded when it is published or uploaded, order 30.1;
  // earlier tracks have no record and count as unknown).
  libraryTrack: (trackId: string): ContentKey => ({ product: "music", contentRef: `track:${trackId}` }),
  // A voice sample of the voice library, per voice and language.
  voiceSample: (voiceRowId: string, language: string): ContentKey => ({ product: "other", contentRef: `voice_sample:${voiceRowId}:${language}`.slice(0, 500) }),
  // Website design: a studio file (background or generator result) and a library decoration.
  siteAsset: (assetId: string): ContentKey => ({ product: "site_design", contentRef: `asset:${assetId}` }),
  decoration: (decorationId: string): ContentKey => ({ product: "site_design", contentRef: `decoration:${decorationId}` }),
  giftDesign: (designId: string): ContentKey => ({ product: "gift_card", contentRef: `design:${designId}` }),
  // The finished picture of one prepared gift: the frozen artwork with its standard texts.
  giftFinal: (giftId: string): ContentKey => ({ product: "gift_card", contentRef: `final:${giftId}` }),
  // A ready-made catalog picture.
  catalogAsset: (assetId: string): ContentKey => ({ product: "create_card", contentRef: `catalog_asset:${assetId}` }),
  // The picture of an editable template of the free "Create Your Own Card" editor, named by its own stored file.
  catalogTemplate: (imagePath: string): ContentKey => ({ product: "create_card", contentRef: `catalog_template:${imagePath}`.slice(0, 500) }),
  // Memory Book files are named by the reference the book itself stores for them.
  bookFile: (path: string): ContentKey => ({ product: "memory_book", contentRef: `file:${path}`.slice(0, 500) }),
} as const;
