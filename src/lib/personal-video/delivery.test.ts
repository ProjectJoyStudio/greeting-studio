import { describe, expect, it } from "vitest";
import { pvgAccessEnd, pvgAccessExpiry, pvgAccessOpen, pvgDaysLeft, pvgDeliveryStatus, pvgDownloadName } from "./delivery";

const first = "2026-11-30T19:20:57.751Z";

describe("PVG 7-day access window", () => {
  it("expires exactly 7 days after the first download", () => {
    expect(pvgAccessExpiry(first).toISOString()).toBe("2026-12-07T19:20:57.751Z");
  });
  it("is open just before and closed at the expiry instant", () => {
    const exp = pvgAccessExpiry(first).toISOString();
    expect(pvgAccessOpen(exp, new Date("2026-12-07T19:20:57.750Z"))).toBe(true);
    expect(pvgAccessOpen(exp, new Date("2026-12-07T19:20:57.751Z"))).toBe(false);
  });
  it("counts remaining days up and reaches 0 after expiry", () => {
    const exp = pvgAccessExpiry(first).toISOString();
    expect(pvgDaysLeft(exp, new Date("2026-12-02T20:00:00Z"))).toBe(5);
    expect(pvgDaysLeft(exp, new Date("2026-12-08T00:00:00Z"))).toBe(0);
  });
  it("reports delivery state for Storage Admin", () => {
    const base = { videoId: "v", videoStatus: "ready", videoDeliveredAt: null, deliveredVideoId: null, firstDownloadAt: null, accessExpiresAt: null };
    expect(pvgDeliveryStatus(base)).toBe("available");
    expect(pvgDeliveryStatus({ ...base, videoStatus: "processing" })).toBe("not_delivered");
    const exp = pvgAccessExpiry(first).toISOString();
    const dl = { ...base, deliveredVideoId: "v", firstDownloadAt: first, accessExpiresAt: exp };
    expect(pvgDeliveryStatus({ ...dl, now: new Date("2026-12-01T00:00:00Z") })).toBe("downloaded");
    expect(pvgDeliveryStatus({ ...dl, now: new Date("2026-12-08T00:00:00Z") })).toBe("access_expired");
  });
  it("always names the download .mp4", () => {
    expect(pvgDownloadName("Анна")).toBe("project-joy-Анна.mp4");
    expect(pvgDownloadName(null)).toBe("project-joy-greeting.mp4");
    expect(pvgDownloadName("a".repeat(200)).endsWith(".mp4")).toBe(true);
  });
});

describe("access after an administrator gave the film back", () => {
  const end = "2026-12-08T10:00:00.000Z";
  it("stays the 7-day window when nothing was restored or no retention deadline is recorded", () => {
    expect(pvgAccessEnd(end, null, "2026-12-31T10:00:00.000Z")).toBe(end);
    expect(pvgAccessEnd(end, "2026-12-09T10:00:00.000Z", null)).toBe(end);
    expect(pvgAccessEnd(null, "2026-12-09T10:00:00.000Z", "2026-12-31T10:00:00.000Z")).toBeNull();
  });
  it("lasts until the recorded retention deadline, never beyond it", () => {
    expect(pvgAccessEnd(end, "2026-12-09T10:00:00.000Z", "2026-12-31T10:00:00.000Z")).toBe("2026-12-31T10:00:00.000Z");
    expect(pvgAccessEnd(end, "2026-12-09T10:00:00.000Z", "2026-12-05T10:00:00.000Z")).toBe(end);
  });
});
