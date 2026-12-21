import { describe, expect, it } from "vitest";
import { joinInterval, nextRun, processSchema, schedulerState, splitInterval, type AccountingProcess } from "./processes";

const base: AccountingProcess = {
  key: "control", enabled: true, intervalMinutes: 360, locked: false, running: false,
  lastAttemptAt: null, lastFinishedAt: null, lastSuccessAt: null, lastResult: null, lastNote: null, lastError: null, lastErrorAt: null, version: 1,
};
const NOW = "2026-12-21T12:05:00.000Z";
const CALL = "2026-12-21T12:00:00.000Z";

describe("scheduler state", () => {
  it("is never calling without a recorded call", () => expect(schedulerState(null, NOW)).toBe("never"));
  it("is calling after a recent call", () => expect(schedulerState(CALL, NOW)).toBe("calling"));
  it("is silent after two missed calls", () => expect(schedulerState("2026-12-21T11:20:00.000Z", NOW)).toBe("silent"));
});

describe("next expected run", () => {
  it("names no time for a process that is off", () => expect(nextRun({ ...base, enabled: false }, CALL, NOW)).toEqual({ kind: "off" }));
  it("names no time while the scheduler has never called, even when switched on", () =>
    expect(nextRun(base, null, NOW)).toEqual({ kind: "no_scheduler" }));
  it("names no time when the scheduler stopped calling", () =>
    expect(nextRun(base, "2026-12-21T10:00:00.000Z", NOW)).toEqual({ kind: "scheduler_silent" }));
  it("keeps automatic payment recording locked", () =>
    expect(nextRun({ ...base, key: "payment_capture", locked: true, enabled: false }, CALL, NOW)).toEqual({ kind: "locked" }));
  it("runs a never-run process at the next call", () =>
    expect(nextRun(base, CALL, NOW)).toEqual({ kind: "at", at: "2026-12-21T12:15:00.000Z" }));
  it("counts the interval from the last attempt and waits for the first call after it", () =>
    expect(nextRun({ ...base, lastAttemptAt: "2026-12-21T09:00:10.000Z", lastResult: "ok" }, CALL, NOW))
      .toEqual({ kind: "at", at: "2026-12-21T15:15:00.000Z" }));
  it("runs once at the next call after a long gap, not once per missed run", () =>
    expect(nextRun({ ...base, lastAttemptAt: "2026-12-01T09:00:00.000Z", lastResult: "ok" }, CALL, NOW))
      .toEqual({ kind: "at", at: "2026-12-21T12:15:00.000Z" }));
  it("tries a failed run again at the next call", () =>
    expect(nextRun({ ...base, lastAttemptAt: "2026-12-21T11:45:00.000Z", lastResult: "failed" }, CALL, NOW))
      .toEqual({ kind: "at", at: "2026-12-21T12:15:00.000Z" }));
  it("says running while a run holds the process", () => expect(nextRun({ ...base, running: true }, CALL, NOW)).toEqual({ kind: "running" }));
});

describe("interval entry", () => {
  it("shows 360 minutes as 6 hours, 1440 as 24 hours and 2880 as 2 days", () => {
    expect(splitInterval(360)).toEqual({ value: "6", unit: "hours" });
    expect(splitInterval(1440)).toEqual({ value: "24", unit: "hours" });
    expect(splitInterval(2880)).toEqual({ value: "2", unit: "days" });
    expect(splitInterval(45)).toEqual({ value: "45", unit: "minutes" });
  });
  it("accepts 15 minutes to 7 days only", () => {
    expect(joinInterval("15", "minutes")).toBe(15);
    expect(joinInterval("7", "days")).toBe(10080);
    expect(joinInterval("14", "minutes")).toBeUndefined();
    expect(joinInterval("8", "days")).toBeUndefined();
    expect(joinInterval("1.5", "hours")).toBeUndefined();
    expect(joinInterval("", "hours")).toBeNull();
  });
  it("refuses switching on without an interval", () => {
    expect(processSchema.safeParse({ key: "control", enabled: true, intervalMinutes: null, version: 1 }).success).toBe(false);
    expect(processSchema.safeParse({ key: "control", enabled: false, intervalMinutes: null, version: 1 }).success).toBe(true);
  });
});
