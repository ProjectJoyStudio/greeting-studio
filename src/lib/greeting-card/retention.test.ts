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
