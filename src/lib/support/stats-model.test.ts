import { describe, expect, it } from "vitest";
import { durationText, retentionOf, shortened, statWindow, type RetentionMap } from "./stats-model";

const none: RetentionMap = {
  customer_operator: null, customer_ai: null, internal_chat: null, internal_notes: null, attachments: null,
  assist_history: null, operator_actions: null, ai_records: null, kb_history: null,
};

describe("support statistics periods", () => {
  const now = new Date("2026-12-16T12:10:00Z");
  it("counts today from UTC midnight and the week as seven days including today", () => {
    expect(statWindow({}, now)).toEqual({ range: "today", from: "2026-12-16T00:00:00.000Z", to: "2026-12-17T00:00:00.000Z" });
    expect(statWindow({ range: "week" }, now).from).toBe("2026-12-10T00:00:00.000Z");
  });
  it("takes whole days for a custom range and falls back to today without both dates", () => {
    expect(statWindow({ range: "custom", from: "2026-12-01", to: "2026-12-03" }, now)).toEqual({ range: "custom", from: "2026-12-01T00:00:00.000Z", to: "2026-12-04T00:00:00.000Z" });
    expect(statWindow({ range: "custom", from: "2026-12-01" }, now).range).toBe("today");
  });
  it("shows missing durations as missing", () => {
    expect(durationText(null)).toBeNull();
    expect(durationText(7500)).toBe("2 h 5 min");
  });
});

describe("support retention periods", () => {
  it("accepts zero, any positive number of days and unlimited", () => {
    expect(retentionOf("")).toBeNull();
    expect(retentionOf("0")).toBe(0);
    expect(retentionOf("36500")).toBe(36500);
    expect(retentionOf("-1")).toBeUndefined();
    expect(retentionOf("1.5")).toBeUndefined();
  });
  it("warns only when a period becomes shorter", () => {
    expect(shortened(none, { ...none, internal_notes: 30 })).toEqual(["internal_notes"]);
    expect(shortened({ ...none, internal_notes: 30 }, { ...none, internal_notes: 10 })).toEqual(["internal_notes"]);
    expect(shortened({ ...none, internal_notes: 30 }, { ...none, internal_notes: 90 })).toEqual([]);
    expect(shortened({ ...none, internal_notes: 30 }, none)).toEqual([]);
  });
});
