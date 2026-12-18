// Written with order 30, mocks extended with orders 30.1 and 30.2; not run by the owner's request.
import { beforeEach, describe, expect, it, vi } from "vitest";

const records = vi.hoisted(() => ({
  readMarkingSettings: vi.fn(), decideAndRecord: vi.fn(), checkRelease: vi.fn(), readMarkingRecord: vi.fn(), recordContentOperation: vi.fn(),
}));
vi.mock("./records.server", () => ({
  ...records, noteProvenanceFailure: vi.fn(), recoverProvenance: vi.fn(async () => ({ recovered: 0, pending: 0 })), reopenMarkingRecord: vi.fn(),
  claimMarking: vi.fn(), finishMarking: vi.fn(), reportProcessing: vi.fn(), saveMarkedCopy: vi.fn(), readProvenance: vi.fn(), recordedContentRefs: vi.fn(),
  missingOperations: vi.fn(async () => []), readProvenanceMany: vi.fn(async () => new Map()),
}));
vi.mock("./jobs.server", () => ({ enqueueMarkingJob: vi.fn(), readJobState: vi.fn(async () => null) }));
// The products' own generation records are not part of these tests.
vi.mock("./expected.server", () => ({ expectedOperations: vi.fn(async () => []), hasGenerationRecord: vi.fn(() => false), designOperationIndex: vi.fn(async () => []) }));
vi.mock("./copies.server", () => ({ activateCopy: vi.fn(), discardCopy: vi.fn(), findReusableCopy: vi.fn(), noteCopyIntent: vi.fn(), requirementOf: vi.fn(() => "r") }));
vi.mock("./process.server", () => ({ processMarking: vi.fn() }));
vi.mock("./worker.server", () => ({ WORKER_MAX_BYTES: 1 }));
vi.mock("@/lib/storage/backup.server", () => ({ backupToReserve: vi.fn(), recordPrimary: vi.fn(), writePlacement: vi.fn() }));
vi.mock("@/lib/storage/customer-files.server", () => ({ R2_BUCKET_MARKER: "r2", signedCustomerUrl: vi.fn() }));
vi.mock("@/lib/storage/registry.server", () => ({ storageFor: vi.fn(() => null) }));

import { contentKeys, noteContentOperation, releaseStoredFile } from "./products.server";

const item = { key: contentKeys.card("c1"), file: { bucket: "r2", path: "users/u/standard-card/p/completed/final.png" } };
const check = (over: Record<string, unknown>) => ({ enforced: true, complete: false, allowed: false, reason: "pending", recordId: "r", marked: null, ...over });

describe("release of a finished file", () => {
  beforeEach(() => vi.clearAllMocks());

  it("passes the file unchanged and touches nothing else while marking is off", async () => {
    records.readMarkingSettings.mockResolvedValue({ enforced: false, processingEnabled: false });
    expect(await releaseStoredFile(item)).toMatchObject({ allowed: true, marked: false, file: item.file });
    expect(records.decideAndRecord).not.toHaveBeenCalled();
    expect(records.checkRelease).not.toHaveBeenCalled();
  });

  it("holds the file when a mandatory marking is missing under enforcement", async () => {
    records.readMarkingSettings.mockResolvedValue({ enforced: true, processingEnabled: false });
    records.checkRelease.mockResolvedValue(check({}));
    expect(await releaseStoredFile(item)).toMatchObject({ allowed: false, reason: "pending" });
  });

  it("never holds content without a recorded origin", async () => {
    records.readMarkingSettings.mockResolvedValue({ enforced: true, processingEnabled: false });
    records.checkRelease.mockResolvedValue(check({ allowed: true, reason: "no_provenance" }));
    expect(await releaseStoredFile(item)).toMatchObject({ allowed: true, marked: false, file: item.file });
  });

  it("hands out the marked copy, not the original, when one is recorded", async () => {
    records.readMarkingSettings.mockResolvedValue({ enforced: true, processingEnabled: false });
    const marked = { bucket: "r2", path: "users/u/standard-card/p/completed/marked-r-1.png", sha256: "sha256:" + "a".repeat(64), size: 10 };
    records.checkRelease.mockResolvedValue(check({ complete: true, allowed: true, reason: "verified", marked }));
    expect(await releaseStoredFile(item)).toMatchObject({ allowed: true, marked: true, file: { bucket: "r2", path: marked.path }, size: 10 });
  });

  it("holds the file when the settings cannot be read", async () => {
    records.readMarkingSettings.mockRejectedValue(new Error("content_marking_unavailable"));
    expect(await releaseStoredFile(item)).toMatchObject({ allowed: false, reason: "check_failed" });
  });
});

describe("reporting an operation", () => {
  it("never interrupts the product", async () => {
    records.recordContentOperation.mockRejectedValue(new Error("content_marking_unavailable"));
    await expect(noteContentOperation({ ...contentKeys.card("c1"), media: "image", kind: "ai_generate", operationKey: "k" })).resolves.toBeUndefined();
  });
});
