import { describe, expect, it } from "vitest";
import { liveThemeOf, readThemeDesign, scheduleProblem, scheduleWindowAt, siteDesignLocationOf, type ThemeSchedule } from "./model";

const at = (iso: string) => Date.parse(iso);
const schedule = (patch: Partial<ThemeSchedule>): ThemeSchedule => ({
  enabled: true, startsAt: "2026-12-20T00:00:00.000Z", endsAt: "2027-01-10T00:00:00.000Z", timezone: "UTC", recurrence: "none", priority: 0, ...patch,
});

describe("theme schedule", () => {
  it("is due only inside its period", () => {
    expect(scheduleWindowAt(schedule({}), at("2026-12-19T23:59:00Z"))).toBeNull();
    expect(scheduleWindowAt(schedule({}), at("2026-12-25T12:00:00Z"))).not.toBeNull();
    expect(scheduleWindowAt(schedule({}), at("2027-01-10T00:00:00Z"))).toBeNull();
  });
  it("a switched-off schedule is never due", () => {
    expect(scheduleWindowAt(schedule({ enabled: false }), at("2026-12-25T12:00:00Z"))).toBeNull();
  });
  it("repeats every year, including across the new year", () => {
    const yearly = schedule({ recurrence: "yearly" });
    expect(scheduleWindowAt(yearly, at("2028-01-05T00:00:00Z"))).not.toBeNull();
    expect(scheduleWindowAt(yearly, at("2028-06-01T00:00:00Z"))).toBeNull();
  });
  it("a yearly schedule needs an end", () => {
    expect(scheduleProblem(schedule({ recurrence: "yearly", endsAt: null }))).toBe("schedule_invalid");
    expect(scheduleProblem(schedule({ timezone: "Mars/Phobos" }))).toBe("timezone_invalid");
  });
});

describe("which theme is on air", () => {
  const now = at("2026-12-25T12:00:00Z");
  it("the standard appearance when nothing is published or due", () => {
    expect(liveThemeOf([], null, now)).toBeNull();
    expect(liveThemeOf([{ id: "a", hasPublished: false, schedule: schedule({}) }], "a", now)).toBeNull();
  });
  it("a due scheduled theme wins over the manual one, and it returns afterwards", () => {
    const themes = [
      { id: "manual", hasPublished: true, schedule: schedule({ enabled: false }) },
      { id: "xmas", hasPublished: true, schedule: schedule({}) },
    ];
    expect(liveThemeOf(themes, "manual", now)).toEqual({ id: "xmas", via: "schedule" });
    expect(liveThemeOf(themes, "manual", at("2027-02-01T00:00:00Z"))).toEqual({ id: "manual", via: "manual" });
  });
  it("overlap: higher priority first, then the period that started last", () => {
    const themes = [
      { id: "early", hasPublished: true, schedule: schedule({ startsAt: "2026-12-01T00:00:00.000Z" }) },
      { id: "late", hasPublished: true, schedule: schedule({}) },
      { id: "top", hasPublished: true, schedule: schedule({ startsAt: "2026-11-01T00:00:00.000Z", priority: 5 }) },
    ];
    expect(liveThemeOf(themes, null, now)?.id).toBe("top");
    expect(liveThemeOf(themes.slice(0, 2), null, now)?.id).toBe("late");
  });
});

describe("where the design may appear", () => {
  it("never in editors, payment or admin pages", () => {
    expect(siteDesignLocationOf("/")).toBe("home");
    expect(siteDesignLocationOf("/about")).toBe("info");
    expect(siteDesignLocationOf("/dashboard")).toBe("cabinet");
    expect(siteDesignLocationOf("/admin/site-design")).toBeNull();
    expect(siteDesignLocationOf("/dashboard/credits")).toBeNull();
  });
});

describe("stored design", () => {
  it("drops layers without a library decoration and clamps values", () => {
    const design = readThemeDesign({ layers: [{ id: "a", decorationId: "nope" }, { id: "b", decorationId: "e53ffdea-35bc-43a9-a9ee-595534e68a65", size: 900, opacity: 0 }] });
    expect(design.layers).toHaveLength(1);
    expect(design.layers[0]?.size).toBe(100);
    expect(design.layers[0]?.opacity).toBe(0.05);
  });
});
