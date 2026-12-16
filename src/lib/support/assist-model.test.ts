import { describe, expect, it } from "vitest";
import { assistFieldKind, assistFieldPage, assistValueOk, cleanAssistState } from "./assist-model";

describe("joint assistance: the only changes an operator may propose", () => {
  it("allows the greeting text and its look on cards", () => {
    expect(assistValueOk("create_card", "text", "Happy birthday")).toBe(true);
    expect(assistValueOk("live_card", "fontSize", 6)).toBe(true);
    expect(assistValueOk("live_card", "color", "#ffcc00")).toBe(true);
    expect(assistValueOk("create_card", "align", "center")).toBe(true);
  });
  it("refuses anything else: prompts, music, files, statuses, prices", () => {
    for (const field of ["prompt", "music", "status", "imageUrl", "fontFamily", "credits", "deleted_at"]) {
      expect(assistValueOk("create_card", field, "x")).toBe(false);
    }
    expect(assistValueOk("create_card", "color", "red")).toBe(false);
    expect(assistValueOk("create_card", "x", 140)).toBe(false);
    expect(assistValueOk("create_card", "text", "a".repeat(2001))).toBe(false);
  });
  it("allows four texts of a video greeting and nothing of its voice, scenes or payment", () => {
    expect(assistValueOk("video_greeting", "recipient", "Anna")).toBe(true);
    expect(assistValueOk("video_greeting", "greeting", "Dear Anna")).toBe(true);
    expect(assistValueOk("video_greeting", "text", "x")).toBe(false);
    expect(assistValueOk("video_greeting", "duration", 30)).toBe(false);
  });
  it("names the Memory Book page a change belongs to", () => {
    expect(assistFieldKind("memory_book", "p3.text")).toBe("text");
    expect(assistFieldPage("p-1.text")).toBe(-1);
    expect(assistValueOk("memory_book", "text", "x")).toBe(false);
    expect(assistValueOk("memory_book", "p3.slots", "x")).toBe(false);
  });
  it("reports only permitted fields to the operator", () => {
    expect(cleanAssistState("create_card", { text: "Hi", token: "secret", x: 50 })).toEqual({ text: "Hi", x: 50 });
  });
});
