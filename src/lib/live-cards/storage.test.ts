import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/storage/customer-files.server", async () => ({
  R2_BUCKET_MARKER: "r2",
  resolveNewProjectRouting: vi.fn(), requireR2: vi.fn(), storeCustomerFileInR2: vi.fn(), signedCustomerUrl: vi.fn(async () => "signed"), readCustomerFile: vi.fn(),
  exactCustomerKey: (u: string, _p: string, proj: string, stage: string, f: string) => `users/${u}/live-card/${proj}/${stage}/${f}`,
}));
import { isLiveCardKey, liveFinalKey, liveKeyParts, routingOfLiveCard, signLiveFile, liveProjectId } from "./storage.server";
import { isDurableBackupKey } from "@/lib/storage/backup.server";

const U = "11111111-1111-4111-8111-111111111111";
const P = "22222222-2222-4222-8222-222222222222";
const A = "33333333-3333-4333-8333-333333333333";

describe("Live Card storage routing", () => {
  it("keeps legacy rows on legacy and pinned rows on their pin", () => {
    expect(routingOfLiveCard({ storage_bucket: "live-greeting-card-images" })).toBe("legacy");
    expect(routingOfLiveCard({ storage_bucket: "r2" })).toBe("r2");
    expect(routingOfLiveCard({ storage_routing: "legacy", storage_bucket: "r2" })).toBe("legacy");
  });
  it("final key stays in the source picture's project", () => {
    expect(liveFinalKey(`users/${U}/live-card/${P}/source/x-image.png`, A, "mp4")).toBe(`users/${U}/live-card/${P}/completed/final-${A}.mp4`);
    expect(liveKeyParts(`users/${U}/live-card/${P}/source/x.png`)).toEqual({ userId: U, projectId: P });
  });
  it("rejects keys outside the Live Card namespace", () => {
    expect(isLiveCardKey(`users/${U}/memory-book/${P}/working/x`)).toBe(false);
    expect(isLiveCardKey(`users/${U}/live-card/${P}/source/../x`)).toBe(false);
    expect(() => liveFinalKey(`users/${U}/standard-card/${P}/source/x.png`, A, "mp4")).toThrow();
  });
  it("never signs a foreign R2 key", async () => {
    expect(await signLiveFile("r2", `users/${U}/memory-book/${P}/working/a.mp4`, 60)).toBeNull();
    expect(await signLiveFile("r2", `users/${U}/live-card/${P}/completed/a.mp4`, 60)).toBe("signed");
  });
  it("uses the session UUID as the project id", () => {
    expect(liveProjectId(P)).toBe(P);
    expect(liveProjectId("not-uuid")).not.toBe("not-uuid");
  });
  it("Live Card keys get the SHA-256 verified backup path", () => {
    expect(isDurableBackupKey(`users/${U}/live-card/${P}/completed/a.mp4`)).toBe(true);
    expect(isDurableBackupKey(`users/${U}/live-card/${P}/other/a.mp4`)).toBe(false);
  });
});
