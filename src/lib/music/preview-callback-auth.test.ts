import { describe, expect, it } from "vitest";
import { authenticateMusicPreviewCallback } from "./preview-callback-auth.server";

describe("external Preview scheduler authentication", () => {
  const secret = "isolated-test-only-scheduler-secret-123456";
  const request = (token: string) => new Request("https://preview.example/api/public/music-preview-process", { method: "POST", headers: { Authorization: `Bearer ${token}` } });
  it("keeps processing unavailable without separate configuration", async () => {
    expect((await authenticateMusicPreviewCallback(request(secret), undefined))?.status).toBe(503);
  });
  it("refuses another credential rather than trusting a user or public key", async () => {
    expect((await authenticateMusicPreviewCallback(request("public-or-user-key"), secret))?.status).toBe(401);
  });
  it("accepts only the configured independent scheduler credential", async () => {
    expect(await authenticateMusicPreviewCallback(request(secret), secret)).toBeNull();
  });
});