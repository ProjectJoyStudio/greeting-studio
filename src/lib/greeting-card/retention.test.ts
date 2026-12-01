import { describe, expect, it } from "vitest";
import { recoveryDecision, startRetention } from "./retention";

const now = new Date("2026-12-01T12:00:00Z");

describe("Create Card 7-day retention", () => {
  it("starts 7 days from download or deletion", () => {
    const r = startRetention({ purge_after: null, retention_started_at: null }, now, 7);
    expect(r.purge_after).toBe("2026-12-08T12:00:00.000Z");
  });
  it("never restarts the countdown on a later deletion", () => {
    const first = { retention_started_at: "2026-11-28T12:00:00.000Z", purge_after: "2026-12-05T12:00:00.000Z" };
    expect(startRetention(first, now, 7)).toEqual(first);
  });
  it("allows recovery only before the deadline", () => {
    const base = { deleted_at: "2026-11-28T12:00:00Z", delivered_at: null, retention_started_at: "2026-11-28T12:00:00Z" };
    expect(recoveryDecision({ ...base, purge_after: "2026-12-05T12:00:00Z" }, now)).toBe("ok");
    expect(recoveryDecision({ ...base, purge_after: "2026-12-01T12:00:00Z" }, now)).toBe("expired");
  });
});

import { startCompletedRetention, startDeletedRetention, toHours } from "./retention";

describe("Create Card global retention periods", () => {
  it("repeat downloads/shares never restart the completed deadline", () => {
    const first = startCompletedRetention({ purge_after: null, retention_started_at: null }, now, 168);
    expect(first.purge_after).toBe("2026-12-08T12:00:00.000Z");
    const again = startCompletedRetention(first, new Date("2026-12-05T00:00:00Z"), 168);
    expect(again).toEqual(first);
  });
  it("deletion starts the trash period at deletion time but never extends an earlier deadline", () => {
    expect(startDeletedRetention({ purge_after: null, retention_started_at: null }, now, 168).purge_after).toBe("2026-12-08T12:00:00.000Z");
    const earlier = { retention_started_at: "2026-11-30T12:00:00.000Z", purge_after: "2026-12-02T12:00:00.000Z" };
    expect(startDeletedRetention(earlier, now, 168).purge_after).toBe(earlier.purge_after);
  });
  it("supports long custom periods such as 10 years", () => {
    expect(toHours(10, "years")).toBe(87600);
  });
});
