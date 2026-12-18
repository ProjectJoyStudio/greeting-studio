// Written with order 30.1, adjusted with order 30.2; not run by the owner's request.
import { beforeEach, describe, expect, it, vi } from "vitest";

const records = vi.hoisted(() => ({
  readMarkingSettings: vi.fn(), decideAndRecord: vi.fn(), checkRelease: vi.fn(), readMarkingRecord: vi.fn(), recordContentOperation: vi.fn(),
  noteProvenanceFailure: vi.fn(), recoverProvenance: vi.fn(), recoverProvenanceBacklog: vi.fn(), reopenMarkingRecord: vi.fn(),
  claimMarking: vi.fn(), finishMarking: vi.fn(), reportProcessing: vi.fn(), saveMarkedCopy: vi.fn(), readProvenance: vi.fn(), recordedContentRefs: vi.fn(),
  missingOperations: vi.fn(async () => []), readProvenanceMany: vi.fn(async () => new Map()), readRecordCost: vi.fn(async () => null),
}));
const jobs = vi.hoisted(() => ({ enqueueMarkingJob: vi.fn(), claimMarkingJobs: vi.fn(), finishMarkingJob: vi.fn(), readJobState: vi.fn(async () => null) }));
// The products' own generation records are not part of these tests.
vi.mock("./expected.server", () => ({ expectedOperations: vi.fn(async () => []), hasGenerationRecord: vi.fn(() => false), designOperationIndex: vi.fn(async () => []) }));
vi.mock("./records.server", () => records);
vi.mock("./jobs.server", () => jobs);
vi.mock("./copies.server", () => ({ activateCopy: vi.fn(), discardCopy: vi.fn(), findReusableCopy: vi.fn(), noteCopyIntent: vi.fn(), requirementOf: vi.fn(() => "r") }));
vi.mock("./process.server", () => ({ processMarking: vi.fn() }));
vi.mock("./worker.server", () => ({ WORKER_MAX_BYTES: 1 }));
vi.mock("@/lib/storage/backup.server", () => ({ backupToReserve: vi.fn(), recordPrimary: vi.fn(), writePlacement: vi.fn() }));
vi.mock("@/lib/storage/customer-files.server", () => ({ R2_BUCKET_MARKER: "r2", signedCustomerUrl: vi.fn() }));
vi.mock("@/lib/storage/registry.server", () => ({ storageFor: vi.fn(() => null) }));

import { jobRetrySeconds, runMarkingJobs } from "./job-runner.server";
import { contentKeys, noteContentOperation, releaseStoredFile } from "./products.server";

const file = { bucket: "r2", path: "users/u/standard-card/p/completed/final.png" };
const item = { key: contentKeys.card("c1"), file };
const operation = { ...contentKeys.card("c1"), media: "image" as const, kind: "ai_generate" as const, operationKey: "op-1" };
const check = (over: Record<string, unknown>) => ({ enforced: true, complete: false, allowed: false, reason: "pending", recordId: "r", origin: "ai_generated", marked: null, ...over });

describe("a failed origin record", () => {
  beforeEach(() => vi.clearAllMocks());

  it("is kept as a failure instead of leaving the item as unknown content", async () => {
    records.recordContentOperation.mockRejectedValue(new Error("down"));
    await noteContentOperation(operation);
    expect(records.noteProvenanceFailure).toHaveBeenCalledWith(operation, "down");
  });

  it("holds the file under enforcement until the record is recovered", async () => {
    records.readMarkingSettings.mockResolvedValue({ enforced: true, processingEnabled: false, schedulingEnabled: false });
    records.checkRelease.mockResolvedValue(check({ reason: "provenance_recording_failed", origin: null }));
    records.recoverProvenance.mockResolvedValue({ recovered: 0, pending: 1 });
    expect(await releaseStoredFile(item)).toMatchObject({ allowed: false, provenance: "recording_failed" });
  });

  it("is recorded again on release and then decided anew", async () => {
    records.readMarkingSettings.mockResolvedValue({ enforced: true, processingEnabled: false, schedulingEnabled: false });
    records.checkRelease
      .mockResolvedValueOnce(check({ reason: "provenance_recording_failed", origin: null }))
      .mockResolvedValueOnce(check({ complete: true, allowed: true, reason: "not_required", origin: "unknown" }));
    records.recoverProvenance.mockResolvedValue({ recovered: 1, pending: 0 });
    expect(await releaseStoredFile(item)).toMatchObject({ allowed: true, provenance: "unknown" });
    expect(records.decideAndRecord).toHaveBeenCalledTimes(2);
  });
});

describe("content without an origin record", () => {
  beforeEach(() => vi.clearAllMocks());

  it("passes as earlier content, and as unrecorded content, also under enforcement", async () => {
    records.readMarkingSettings.mockResolvedValue({ enforced: true, processingEnabled: false, schedulingEnabled: false });
    records.checkRelease.mockResolvedValueOnce(check({ allowed: true, reason: "legacy_content", origin: null }));
    expect(await releaseStoredFile(item)).toMatchObject({ allowed: true, marked: false, provenance: "legacy" });
    records.checkRelease.mockResolvedValueOnce(check({ allowed: true, reason: "no_provenance", origin: null }));
    expect(await releaseStoredFile(item)).toMatchObject({ allowed: true, marked: false, provenance: "none" });
    expect(jobs.enqueueMarkingJob).not.toHaveBeenCalled();
  });
});

describe("background jobs", () => {
  beforeEach(() => vi.clearAllMocks());

  it("writes the job when a finished file is reported", async () => {
    records.recordContentOperation.mockResolvedValue({});
    await noteContentOperation({ ...operation, final: file });
    expect(jobs.enqueueMarkingJob).toHaveBeenCalledWith(expect.objectContaining({ key: item.key, file }), true);
  });

  it("writes the job, without restarting a failed one, when a release finds a marking missing", async () => {
    records.readMarkingSettings.mockResolvedValue({ enforced: true, processingEnabled: false, schedulingEnabled: false });
    records.checkRelease.mockResolvedValue(check({ reason: "pending" }));
    expect(await releaseStoredFile(item, { process: false })).toMatchObject({ allowed: false });
    expect(jobs.enqueueMarkingJob).toHaveBeenCalledWith({ key: item.key, file, usage: "standalone" }, false, true);
  });

  it("takes no job while scheduling is switched off", async () => {
    records.readMarkingSettings.mockResolvedValue({ enforced: false, processingEnabled: true, schedulingEnabled: false });
    expect(await runMarkingJobs()).toMatchObject({ state: "off", taken: 0 });
    expect(jobs.claimMarkingJobs).not.toHaveBeenCalled();
  });

  it("waits longer after every attempt, at most six hours", () => {
    expect([1, 2, 3].map(jobRetrySeconds)).toEqual([300, 1200, 4800]);
    expect(jobRetrySeconds(9)).toBe(21600);
  });
});
