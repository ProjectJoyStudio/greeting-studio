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
import { backupToReserve, recordPrimary, writePlacement } from "@/lib/storage/backup.server";
import { R2_BUCKET_MARKER, signedCustomerUrl } from "@/lib/storage/customer-files.server";
import { storageFor } from "@/lib/storage/registry.server";
import type { StoredMarkingFile } from "./engines";
import { mediaOfFormat, sniffFormat } from "./formats";
import { activateCopy, discardCopy, findReusableCopy, noteCopyIntent, requirementOf, type CopySource } from "./copies.server";
import { enqueueMarkingJob, type JobFile } from "./jobs.server";
import { decideMarking, type MarkingResults } from "./model";
import { processMarking } from "./process.server";
import {
  checkRelease, claimMarking, decideAndRecord, finishMarking, noteProvenanceFailure, readMarkingRecord, readMarkingSettings,
  readProvenance, recordContentOperation, recordedContentRefs, recoverProvenance, reopenMarkingRecord, reportProcessing, saveMarkedCopy,
  type ContentKey, type MarkedCopy, type MarkingRecordRow, type MarkingSettings, type OperationInput,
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
}

// A record is processed again after a failure at most this many times, each time on a release request.
const MAX_ATTEMPTS = 5;
const outputRef = (file: ContentFile): string => `${file.bucket}:${file.path}`.slice(0, 500);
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
    await enqueueMarkingJob({ key: { product: input.product, contentRef: input.contentRef }, file: final, userId: input.userId ?? null, projectId: input.projectId ?? null }, true);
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
export type MarkingRun = "no_provenance" | "not_needed" | "done" | "reused" | "processed" | "exhausted" | "not_markable" | "source_missing" | "storage_unavailable";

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
export async function runMarking(item: ReleaseItem): Promise<MarkingRun> {
  const decided = await decideAndRecord(item.key, outputRef(item.file));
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

const pass = (item: ReleaseItem, reason: string, provenance: ProvenanceState = "not_checked"): ReleaseAnswer => ({ allowed: true, reason, file: item.file, marked: false, sha256: null, size: null, provenance });
const hold = (item: ReleaseItem, reason: string, provenance: ProvenanceState = "not_checked"): ReleaseAnswer => ({ allowed: false, reason, file: item.file, marked: false, sha256: null, size: null, provenance });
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
    return { active: true, release: async (item) => hold(item, "check_failed") };
  }
  if (!settings.enforced && !settings.processingEnabled) {
    return { active: false, release: async (item) => pass(item, "marking_off") };
  }
  return {
    active: true,
    async release(item, options) {
      const ref = outputRef(item.file);
      const prepare = async (): Promise<void> => {
        try {
          if (settings.processingEnabled && options?.process !== false) await runMarking(item);
          else await decideAndRecord(item.key, ref);
        } catch (error) {
          // Unavailable engines, worker or storage never stop a release by themselves: the check below decides.
          console.error("Content marking: a file could not be prepared for release.", item.key.product, describe(error));
        }
      };
      await prepare();
      let check = await checkRelease(item.key, ref, item.createdAt);
      if (check.reason === "provenance_recording_failed") {
        // Controlled recovery: record again what could not be recorded, then decide anew. Until
        // that succeeds the file is held when enforcement is on (the check answers so).
        try {
          if ((await recoverProvenance(item.key)).recovered > 0) {
            await prepare();
            check = await checkRelease(item.key, ref, item.createdAt);
          }
        } catch (error) {
          console.error("Content marking: a failed origin record could not be recovered.", item.key.product, describe(error));
        }
      }
      const provenance = provenanceOf(check.reason, check.origin);
      if (check.reason === "check_failed") return settings.enforced ? hold(item, "check_failed", provenance) : pass(item, "check_failed_not_enforced", provenance);
      if (!check.complete && WAITING.has(check.reason)) await enqueueMarkingJob({ key: item.key, file: item.file }, false);
      if (!check.allowed) return hold(item, check.reason, provenance);
      if (!check.marked) return pass(item, check.reason, provenance);
      return { allowed: true, reason: check.reason, file: { bucket: check.marked.bucket, path: check.marked.path }, marked: true, sha256: check.marked.sha256, size: check.marked.size, provenance };
    },
  };
}

// Which of these items will carry the visible AI icon when released, for editor previews. Only
// the caller's own items and shared library items are answered. While marking is off: nothing,
// after one settings read. Decided by the same rules as a release (decideMarking); never throws.
export async function previewDisclosure(userId: string, keys: readonly ContentKey[]): Promise<{ active: boolean; refs: string[] }> {
  try {
    const settings = await readMarkingSettings();
    if (!settings.enforced && !settings.processingEnabled) return { active: false, refs: [] };
    const refs: string[] = [];
    for (const key of keys) {
      const row = await readProvenance(key);
      if (!row || (row.userId && row.userId !== userId)) continue;
      const decision = decideMarking({ origin: row.origin, uncertain: row.uncertain, media: row.media, existing: row.existing });
      if (decision.visible === "required" || decision.visible === "present") refs.push(`${key.product}:${key.contentRef}`);
    }
    return { active: true, refs };
  } catch (error) {
    console.error("Content marking: preview disclosure could not be read.", describe(error));
    return { active: false, refs: [] };
  }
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
  // A ready-made catalog picture.
  catalogAsset: (assetId: string): ContentKey => ({ product: "create_card", contentRef: `catalog_asset:${assetId}` }),
  // Memory Book files are named by the reference the book itself stores for them.
  bookFile: (path: string): ContentKey => ({ product: "memory_book", contentRef: `file:${path}`.slice(0, 500) }),
} as const;
