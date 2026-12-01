import { beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ rows: [] as Array<Record<string, any>> }));
const client = {
  from: () => {
    const filters: Array<(row: Record<string, any>) => boolean> = [];
    let patch: Record<string, any> | null = null;
    const run = () => {
      const rows = state.rows.filter(row => filters.every(f => f(row)));
      if (patch) for (const row of rows) Object.assign(row, patch);
      return { data: rows.map(row => ({ ...row })), error: null };
    };
    const query: any = {
      select: () => query, eq: (key: string, value: unknown) => { filters.push(row => row[key] === value); return query; },
      is: (key: string, value: unknown) => { filters.push(row => row[key] === value); return query; },
      or: () => query, update: (value: Record<string, any>) => { patch = value; return query; },
      upsert: async (value: Record<string, any>) => { if (!state.rows.some(row => row.object_key === value.object_key && row.provider === value.provider)) state.rows.push({ id: "placement", attempts: 0, backup_retry_count: 0, backup_lease_token: null, ...value }); return { error: null }; },
      single: async () => ({ data: run().data[0] ?? null, error: null }),
      maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(run()).then(resolve),
    };
    return query;
  },
};
import { claimSystemBackup as claim, enqueueSystemBackup as enqueue, systemChecksumsMatch } from "./system-backup.server";
const enqueueSystemBackup = (key: string, checksum: string, size: number) => enqueue(key, checksum, size, client);
const claimSystemBackup = (key: string, token: string, manual: boolean) => claim(key, token, manual, client);
const key = "system/backup-tests/isolated.txt";
describe("system jobs on existing placement queue", () => {
  it("shows verified Admin status only for matching complete SHA-256 values", () => {
    const checksum = "sha256:" + "a".repeat(64);
    expect(systemChecksumsMatch(checksum, checksum)).toBe(true);
    expect(systemChecksumsMatch(checksum, "sha256:" + "b".repeat(64))).toBe(false);
    expect(systemChecksumsMatch(null, null)).toBe(false);
    expect(systemChecksumsMatch("size_only", "size_only")).toBe(false);
  });
  beforeEach(() => { state.rows = []; });
  it("deduplicates registration and concurrent claims", async () => {
    await Promise.all([enqueueSystemBackup(key, "sha256:new", 10), enqueueSystemBackup(key, "sha256:new", 10)]);
    expect(state.rows).toHaveLength(1);
    const claims = await Promise.all([claimSystemBackup(key, "one", false), claimSystemBackup(key, "two", false)]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(state.rows[0]?.backup_retry_count).toBe(1);
  });
  it("preserves existing verified files without enqueue or recopy", async () => {
    state.rows.push({ id: "old", object_key: key, provider: "b2", role: "backup", status: "present", checksum: "sha256:new", backup_retry_count: 0, backup_lease_token: null });
    await enqueueSystemBackup(key, "sha256:new", 10);
    expect(state.rows[0]?.status).toBe("present");
    expect(await claimSystemBackup(key, "one", false)).toBe(null);
  });
  it("queues an updated system revision while retaining previous verified checksum", async () => {
    state.rows.push({ id: "old", object_key: key, provider: "b2", role: "backup", status: "present", checksum: "sha256:old", backup_retry_count: 4, backup_lease_token: null });
    await enqueueSystemBackup(key, "sha256:new", 10);
    expect(state.rows[0]).toMatchObject({ status: "pending", checksum: "sha256:old", backup_retry_count: 0, backup_auto_retry: true });
  });
  it("bounds automatic retries to five attempts", async () => {
    await enqueueSystemBackup(key, "sha256:new", 10);
    const row = state.rows[0]; if (!row) throw new Error("missing row");
    row.backup_retry_count = 5;
    expect(await claimSystemBackup(key, "one", false)).toBe(null);
    expect(row.backup_retry_count).toBe(5);
  });
  it("recovers an expired lease without losing multipart checkpoints", async () => {
    await enqueueSystemBackup(key, "sha256:new", 10);
    const row = state.rows[0]; if (!row) throw new Error("missing row");
    Object.assign(row, { status: "copying", backup_lease_token: "interrupted", backup_lease_until: new Date(0).toISOString(), transfer_state: { uploadId: "retained", parts: [{ number: 1, etag: "part" }] } });
    const claimed = await claimSystemBackup(key, "restart", false);
    expect(claimed?.transfer_state).toEqual({ uploadId: "retained", parts: [{ number: 1, etag: "part" }] });
    expect(claimed?.backup_lease_token).toBe("restart");
  });
  it("does not claim customer files or override retry backoff", async () => {
    await expect(claimSystemBackup("users/u/memory-book/b/working/a", "token", false)).rejects.toThrow("invalid_system_backup_key");
    await enqueueSystemBackup(key, "sha256:new", 10);
    const row = state.rows[0]; if (!row) throw new Error("missing row");
    row.retry_after = new Date(Date.now() + 60_000).toISOString();
    expect(await claimSystemBackup(key, "token", false)).toBe(null);
  });
});