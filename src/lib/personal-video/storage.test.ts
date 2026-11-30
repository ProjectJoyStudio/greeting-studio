import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  removed: [] as Array<{ bucket: string; paths: string[] }>,
  routingRow: { user_id: "", storage_routing: "legacy" as string | null },
}));
const { store, requireR2, legacyUpload } = vi.hoisted(() => ({
  store: vi.fn(async (a: { userId: string; projectId: string; stage: string; fileName: string }) => ({ bucket: "r2", path: `users/${a.userId}/personal-video-greeting/${a.projectId}/${a.stage}/x-${a.fileName}` })),
  requireR2: vi.fn(),
  legacyUpload: vi.fn(async () => ({ error: null })),
}));
const removed = h.removed;

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: h.routingRow, error: null }) }) }) }),
    storage: { from: (bucket: string) => ({ upload: legacyUpload, remove: async (paths: string[]) => { removed.push({ bucket, paths }); return {}; } }) },
  },
}));
vi.mock("@/lib/storage/customer-files.server", async () => {
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return {
    R2_BUCKET_MARKER: "r2",
    resolveNewProjectRouting: vi.fn(), requireR2, storeCustomerFileInR2: store,
    signedCustomerUrl: vi.fn(async () => "signed"), readCustomerFile: vi.fn(),
    exactCustomerKey: vi.fn(), signedCustomerUpload: vi.fn(), adoptUploadedCustomerFile: vi.fn(),
    isOwnedCustomerKey: (path: string, userId: string, _p: string, projectId?: string) => {
      const prefix = `users/${userId}/personal-video-greeting/`;
      if (!path.startsWith(prefix) || path.includes("..")) return false;
      const project = path.slice(prefix.length).split("/")[0] ?? "";
      return UUID.test(project) && (!projectId || project === projectId);
    },
  };
});

import { pvgSignedUrl, removeLegacyPvgFiles, storePvgFile, pvgR2PathAllowed } from "./storage.server";

const U = "11111111-1111-4111-8111-111111111111";
const V = "44444444-4444-4444-8444-444444444444";
const P = "22222222-2222-4222-8222-222222222222";
const base = { projectId: P, userId: U, stage: "completed" as const, fileName: "video.mp4", bytes: new Uint8Array([1]), contentType: "video/mp4", legacyBucket: "pvg-videos", legacyPath: `${U}/${P}/a.mp4` };

describe("PVG storage routing", () => {
  it("a project pinned to R2 writes to R2 and never to Lovable Cloud", async () => {
    h.routingRow = { user_id: U, storage_routing: "r2" };
    const out = await storePvgFile(base);
    expect(out.bucket).toBe("r2");
    expect(legacyUpload).not.toHaveBeenCalled();
  });
  it("an R2 failure throws instead of falling back to Lovable Cloud", async () => {
    h.routingRow = { user_id: U, storage_routing: "r2" };
    store.mockRejectedValueOnce(new Error("r2_write_failed"));
    await expect(storePvgFile(base)).rejects.toThrow("r2_write_failed");
    expect(legacyUpload).not.toHaveBeenCalled();
  });
  it("a legacy project keeps writing to its Lovable Cloud bucket", async () => {
    h.routingRow = { user_id: U, storage_routing: "legacy" };
    expect(await storePvgFile(base)).toEqual({ bucket: "pvg-videos", path: `${U}/${P}/a.mp4` });
  });
  it("never signs an R2 key of another customer or product", async () => {
    expect(await pvgSignedUrl("r2", `users/${V}/personal-video-greeting/${P}/completed/a.mp4`, 60, { userId: U, projectId: P })).toBeNull();
    expect(await pvgSignedUrl("r2", `users/${U}/memory-book/${P}/working/a.mp4`, 60)).toBeNull();
    expect(pvgR2PathAllowed(`users/${U}/personal-video-greeting/${P}/completed/../a.mp4`)).toBe(false);
    expect(await pvgSignedUrl("r2", `users/${U}/personal-video-greeting/${P}/completed/a.mp4`, 60, { userId: U, projectId: P })).toBe("signed");
  });
  it("superseded-file removal never deletes R2 files", async () => {
    removed.length = 0;
    await removeLegacyPvgFiles([{ bucket: "r2", path: `users/${U}/personal-video-greeting/${P}/working/v.mp3` }, { bucket: "generated-audio", path: "old.mp3" }]);
    expect(removed).toEqual([{ bucket: "generated-audio", paths: ["old.mp3"] }]);
  });
});
