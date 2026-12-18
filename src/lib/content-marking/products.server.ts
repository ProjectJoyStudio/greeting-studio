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
import { backupToReserve, recordPrimary, writePlacement } from "@/lib/storage/backup.server";
import { R2_BUCKET_MARKER, signedCustomerUrl } from "@/lib/storage/customer-files.server";
import { storageFor } from "@/lib/storage/registry.server";
import type { StoredMarkingFile } from "./engines";
import { mediaOfFormat, sniffFormat } from "./formats";
import { processMarking } from "./process.server";
import {
  checkRelease, decideAndRecord, readMarkingRecord, readMarkingSettings, recordContentOperation,
  type ContentKey, type MarkedCopy, type MarkingSettings, type OperationInput,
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
}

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
}

// A record is processed again after a failure at most this many times, each time on a release request.
const MAX_ATTEMPTS = 5;
const outputRef = (file: ContentFile): string => `${file.bucket}:${file.path}`.slice(0, 500);
const describe = (error: unknown): string => (error instanceof Error ? error.message : "error");

// Reports one real server-side operation. Never throws: the product's own work is already done.
export async function noteContentOperation(input: OperationInput): Promise<void> {
  try {
    await recordContentOperation(input);
  } catch (error) {
    console.error("Content marking: an operation could not be recorded.", input.product, input.kind, describe(error));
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

// Decides what the file needs and, when something must be applied, runs the engines once.
async function runMarking(item: ReleaseItem): Promise<void> {
  const decided = await decideAndRecord(item.key, outputRef(item.file));
  if (!decided.recordId || decided.decision?.outcome !== "mark") return;
  if (!["pending", "failed", "processing"].includes(decided.recordStatus ?? "pending")) return;
  const record = await readMarkingRecord(decided.recordId);
  if (!record || record.attempts >= MAX_ATTEMPTS) return;
  // Marked copies are written only to private R2. A file in the earlier storage stays as it is.
  if (item.file.bucket !== R2_BUCKET_MARKER) {
    console.warn("Content marking: a file outside R2 cannot be marked.", item.key.product);
    return;
  }
  const primary = storageFor("primary");
  if (!primary) return;
  const info = await primary.head(item.file.path);
  if (!info || info.sizeBytes <= 0) return;

  const slash = item.file.path.lastIndexOf("/");
  const folder = item.file.path.slice(0, slash + 1);
  const name = item.file.path.slice(slash + 1);
  const extension = /\.[a-z0-9]{2,5}$/i.exec(name)?.[0].toLowerCase() ?? "";
  // A new name for every run: nothing existing is ever overwritten.
  const run = crypto.randomUUID().slice(0, 8);
  const markedKey = (part: string): string => `${folder}marked-${decided.recordId}-${run}${part}${extension}`;
  const fallbackType = info.contentType || "application/octet-stream";

  if (info.sizeBytes <= WORKER_MAX_BYTES) {
    const bytes = await primary.getBytes(item.file.path);
    if (!bytes) return;
    await processMarking({
      recordId: decided.recordId,
      file: { bytes, contentType: fallbackType, media: mediaOfFormat(sniffFormat(bytes)) },
      save: async (result) => {
        if ("key" in result) throw new Error("unexpected_result");
        const key = markedKey("");
        if (!(await primary.put(key, result.bytes as unknown as BodyInit, result.contentType))) throw new Error("r2_write_failed");
        return registerMarkedCopy(key, { sha256: await sha256Of(result.bytes), size: result.bytes.byteLength });
      },
    });
    return;
  }

  // Too large for the web server's memory: the file stays in storage and the worker streams it.
  const digest = await primary.digest(item.file.path);
  const format = sniffFormat(await primary.readRange(item.file.path, 0, 4095));
  const stored: StoredMarkingFile = { key: item.file.path, sha256: digest.checksum, size: digest.sizeBytes, format, contentType: fallbackType, media: mediaOfFormat(format) };
  if (!stored.sha256 || stored.size !== info.sizeBytes) return;
  await processMarking({
    recordId: decided.recordId,
    stored,
    targetKey: (step) => markedKey(`-${step + 1}`),
    discard: (key) => primary.deleteObject(key),
    save: async (result) => {
      if (!("key" in result)) throw new Error("unexpected_result");
      return registerMarkedCopy(result.key, { sha256: result.sha256, size: result.size });
    },
  });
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

const pass = (item: ReleaseItem, reason: string): ReleaseAnswer => ({ allowed: true, reason, file: item.file, marked: false, sha256: null, size: null });
const hold = (item: ReleaseItem, reason: string): ReleaseAnswer => ({ allowed: false, reason, file: item.file, marked: false, sha256: null, size: null });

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
      try {
        if (settings.processingEnabled && options?.process !== false) await runMarking(item);
        else await decideAndRecord(item.key, outputRef(item.file));
      } catch (error) {
        // Unavailable engines, worker or storage never stop a release by themselves: the check below decides.
        console.error("Content marking: a file could not be prepared for release.", item.key.product, describe(error));
      }
      const check = await checkRelease(item.key, outputRef(item.file));
      if (check.reason === "check_failed") return settings.enforced ? hold(item, "check_failed") : pass(item, "check_failed_not_enforced");
      if (!check.allowed) return hold(item, check.reason);
      if (!check.marked) return pass(item, check.reason);
      return { allowed: true, reason: check.reason, file: { bucket: check.marked.bucket, path: check.marked.path }, marked: true, sha256: check.marked.sha256, size: check.marked.size };
    },
  };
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
  // Shared library tracks have no origin record yet: as a source they count as unknown.
  libraryTrack: (trackId: string): ContentKey => ({ product: "music", contentRef: `track:${trackId}` }),
  // Memory Book files are named by the reference the book itself stores for them.
  bookFile: (path: string): ContentKey => ({ product: "memory_book", contentRef: `file:${path}`.slice(0, 500) }),
} as const;
