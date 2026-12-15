import { describe, expect, it } from "vitest";
import { deliveryState, notificationState, schedulerState } from "./admin-model";

const now = "2026-12-15T12:00:00.000Z";

describe("calendar monitoring states", () => {
  it("never shows a switched-off scheduler as operational", () => {
    expect(schedulerState({ enabled: false, lastRunAt: now, lastSuccessAt: now, failures: 0, now })).toBe("disabled");
  });
  it("shows a scheduler that is on but has never run as unconfigured", () => {
    expect(schedulerState({ enabled: true, lastRunAt: null, lastSuccessAt: null, failures: 0, now })).toBe("unconfigured");
  });
  it("shows a failing or silent scheduler as failed", () => {
    expect(schedulerState({ enabled: true, lastRunAt: now, lastSuccessAt: now, failures: 2, now })).toBe("failed");
    expect(schedulerState({ enabled: true, lastRunAt: now, lastSuccessAt: "2026-12-15T11:00:00.000Z", failures: 0, now })).toBe("failed");
  });
  it("shows a recently successful scheduler as operational", () => {
    expect(schedulerState({ enabled: true, lastRunAt: now, lastSuccessAt: "2026-12-15T11:59:00.000Z", failures: 0, now })).toBe("operational");
  });
  it("shows delivery without a connected provider as unconfigured, and switched-off delivery as disabled", () => {
    expect(deliveryState({ provider: "none", providerReady: false, deliveryEnabled: true, scheduler: "operational" })).toBe("unconfigured");
    expect(deliveryState({ provider: "x", providerReady: true, deliveryEnabled: false, scheduler: "operational" })).toBe("disabled");
    expect(deliveryState({ provider: "x", providerReady: true, deliveryEnabled: true, scheduler: "disabled" })).toBe("disabled");
  });
});

describe("notification display state", () => {
  it("keeps an uncertain submission apart from success and failure", () => {
    expect(notificationState("unknown", now, Date.parse(now))).toBe("unconfirmed");
    expect(notificationState("submitted", now, Date.parse(now))).toBe("submitted");
  });
});
