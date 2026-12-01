import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ ticket: vi.fn(), finalize: vi.fn() }));
vi.mock("./site-media.functions", () => ({ createSiteMediaUpload: mocks.ticket, finalizeSiteMediaUpload: mocks.finalize, uploadSmallSiteMedia: vi.fn() }));
import { uploadSiteMediaFile } from "./site-media-upload";
import { isSiteMediaUploadKey, validSiteMediaContentType } from "./site-media";

const id = "123e4567-e89b-42d3-a456-426614174000";
const key = "123e4567-e89b-42d3-a456-426614174001";

describe("Admin site media R2 upload", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mocks.ticket.mockReset();
    mocks.finalize.mockReset();
  });

  it("accepts only exact server-issued system keys for each category", () => {
    expect(isSiteMediaUploadKey("catalog", `system/catalog/backgrounds/${key}.png`, "")).toBe(true);
    expect(isSiteMediaUploadKey("catalog", `system/catalog/backgrounds/${key}.png`, id)).toBe(true);
    expect(isSiteMediaUploadKey("hero", `system/other/site/hero/${id}/${key}.webp`, id)).toBe(true);
    expect(isSiteMediaUploadKey("promo", `system/other/site/promos/${id}/${key}.mp4`, id)).toBe(true);
    expect(isSiteMediaUploadKey("catalog", `system/other/site/hero/${id}/${key}.png`, "")).toBe(false);
    expect(isSiteMediaUploadKey("hero", `system/other/site/hero/${id}/../${key}.png`, id)).toBe(false);
    expect(isSiteMediaUploadKey("promo", `system/other/site/promos/${id}/${key}.mp4`, "")).toBe(false);
  });

  it("keeps images and promotional videos in their respective formats", () => {
    expect(validSiteMediaContentType("catalog", "image/webp")).toBe(true);
    expect(validSiteMediaContentType("hero", "image/avif")).toBe(true);
    expect(validSiteMediaContentType("promo", "video/webm")).toBe(true);
    expect(validSiteMediaContentType("catalog", "video/mp4")).toBe(false);
    expect(validSiteMediaContentType("promo", "image/png")).toBe(false);
  });

  it.each([
    ["catalog", "", `system/catalog/backgrounds/${key}.png`, "image/png"],
    ["hero", id, `system/other/site/hero/${id}/${key}.png`, "image/png"],
    ["promo", id, `system/other/site/promos/${id}/${key}.mp4`, "video/mp4"],
  ] as const)("uploads %s directly to R2 and finalizes its backup registration", async (category, targetId, objectKey, contentType) => {
    mocks.ticket.mockResolvedValue({ ok: true, key: objectKey, uploadUrl: "https://upload.invalid/signed", contentType });
    mocks.finalize.mockResolvedValue({ ok: true, bucket: "r2", path: objectKey, backupQueued: true });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 200 }));
    const file = new File(["small"], `disposable.${contentType === "video/mp4" ? "mp4" : "png"}`, { type: contentType });
    const result = await uploadSiteMediaFile({ category, targetId, file });
    expect(fetchMock).toHaveBeenCalledWith("https://upload.invalid/signed", expect.objectContaining({ method: "PUT", body: file }));
    expect(mocks.finalize).toHaveBeenCalledWith({ data: expect.objectContaining({ category, targetId, key: objectKey, fileSize: 5 }) });
    expect(result).toMatchObject({ ok: true, bucket: "r2", path: objectKey, backupQueued: true });
  });

  it("fails closed without a legacy upload when R2 rejects the file", async () => {
    mocks.ticket.mockResolvedValue({ ok: true, key: `system/catalog/backgrounds/${key}.png`, uploadUrl: "https://upload.invalid/signed", contentType: "image/png" });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 403 }));
    await expect(uploadSiteMediaFile({ category: "catalog", file: new File(["x"], "x.png", { type: "image/png" }) })).rejects.toThrow("site_media_r2_http_403");
    expect(mocks.finalize).not.toHaveBeenCalled();
  });
});
