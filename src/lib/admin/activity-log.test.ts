import { describe, expect, it } from "vitest";
import { ACTIVITY_PAGE_SIZE, activityPageCount, activitySection, buildActivityFilters, isUuid, sectionPrefixes } from "./activity-log";

const empty = { employee: "", customer: "", action: "", section: "", from: "", to: "" };

describe("administrator activity log", () => {
  it("shows 20 records per page", () => {
    expect(ACTIVITY_PAGE_SIZE).toBe(20);
    expect(activityPageCount(0)).toBe(1);
    expect(activityPageCount(20)).toBe(1);
    expect(activityPageCount(21)).toBe(2);
    expect(activityPageCount(722)).toBe(37);
  });

  it("groups technical identifiers into administration sections", () => {
    expect(activitySection("user_card.recovered")).toBe("greeting_cards");
    expect(activitySection("live_greeting.deleted")).toBe("live_cards");
    expect(activitySection("accounting.expense_recorded")).toBe("accounting");
    expect(activitySection("something_new.done")).toBe("other");
  });

  it("filters a section by its prefixes and the rest by exclusion", () => {
    expect(sectionPrefixes("video_greetings")).toEqual({ prefixes: ["pvg_draft", "pvg_project"], exclude: false });
    expect(sectionPrefixes("other")?.exclude).toBe(true);
    expect(sectionPrefixes("other")?.prefixes).toContain("accounting");
    expect(sectionPrefixes("unknown")).toBeNull();
  });

  it("sends only the filters that are set", () => {
    expect(buildActivityFilters(empty)).toEqual({});
    expect(buildActivityFilters({ ...empty, employee: "  anna ", section: "music" })).toEqual({ employee: "anna", section: "music" });
  });

  it("includes the whole end day of a date range", () => {
    const f = buildActivityFilters({ ...empty, from: "2027-01-01", to: "2027-01-01" });
    expect(new Date(f.to ?? "").getTime() - new Date(f.from ?? "").getTime()).toBe(24 * 60 * 60 * 1000);
  });

  it("accepts only a complete Customer ID", () => {
    expect(isUuid("ddb9c1b8-8531-4371-a5f0-ef1f10089632")).toBe(true);
    expect(isUuid("ddb9c1b8")).toBe(false);
  });
});
