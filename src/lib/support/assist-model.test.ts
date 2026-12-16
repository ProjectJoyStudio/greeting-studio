import { describe, expect, it } from "vitest";
import { assistFieldKind, assistFieldPage, assistValueOk, cleanAssistState } from "./assist-model";

describe("joint assistance: the only changes an operator may propose", () => {
  it("allows the greeting text and its look on cards", () => {
    expect(assistValueOk("create_card", "text", "Happy birthday")).toBe(true);
    expect(assistValueOk("live_card", "fontSize", 6)).toBe(true);
    expect(assistValueOk("live_card", "color", "#ffcc00")).toBe(true);
    expect(assistValueOk("create_card", "align", "center")).toBe(true);
  });
  it("allows the whole text look and an existing artwork variant on a card", () => {
    expect(assistValueOk("create_card", "fontFamily", "'Inter', system-ui, sans-serif")).toBe(true);
    expect(assistValueOk("create_card", "fontFamily", "Comic Sans MS")).toBe(false);
    expect(assistValueOk("create_card", "shadow", true)).toBe(true);
    expect(assistValueOk("create_card", "backgroundOpacity", 0.4)).toBe(true);
    expect(assistValueOk("create_card", "backgroundOpacity", 2)).toBe(false);
    expect(assistValueOk("create_card", "variant", "6f1c2a34-5b6d-4e7f-8a9b-0c1d2e3f4a5b")).toBe(true);
  });
  it("allows library music and its volume on a Live Card, never generated or uploaded music", () => {
    expect(assistValueOk("live_card", "music", "")).toBe(true);
    expect(assistValueOk("live_card", "music", "6f1c2a34-5b6d-4e7f-8a9b-0c1d2e3f4a5b")).toBe(true);
    expect(assistValueOk("live_card", "music", "generated")).toBe(false);
    expect(assistValueOk("live_card", "musicVolume", "quiet")).toBe(true);
    expect(assistValueOk("create_card", "music", "")).toBe(false);
  });
  it("refuses anything else: prompts, files, statuses, prices", () => {
    for (const field of ["prompt", "status", "imageUrl", "credits", "deleted_at", "duration", "share", "final"]) {
      expect(assistValueOk("create_card", field, "x")).toBe(false);
    }
    expect(assistValueOk("create_card", "color", "red")).toBe(false);
    expect(assistValueOk("create_card", "x", 140)).toBe(false);
    expect(assistValueOk("create_card", "text", "a".repeat(4001))).toBe(false);
  });
  it("allows texts and sound levels of a video greeting and nothing of its length, voice, scenes or payment", () => {
    expect(assistValueOk("video_greeting", "action", "They wave")).toBe(true);
    expect(assistValueOk("video_greeting", "musicLevel", 0.3)).toBe(true);
    expect(assistValueOk("video_greeting", "selectedScene", "6f1c2a34-5b6d-4e7f-8a9b-0c1d2e3f4a5b")).toBe(false);
    expect(assistValueOk("video_greeting", "voice", "x")).toBe(false);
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
  it("allows the layout, photo placement, frame and decorations of a Memory Book page, never its video or background", () => {
    expect(assistValueOk("memory_book", "p3.layout", "two_rows")).toBe(true);
    expect(assistValueOk("memory_book", "p3.slots", "[]")).toBe(true);
    expect(assistValueOk("memory_book", "p3.frame", "{\"x\":0,\"y\":0,\"scale\":1}")).toBe(true);
    expect(assistValueOk("memory_book", "p3.frame", "[]")).toBe(false);
    expect(assistValueOk("memory_book", "p3.decorations", "[]")).toBe(true);
    expect(assistValueOk("memory_book", "p3.video", "6f1c2a34-5b6d-4e7f-8a9b-0c1d2e3f4a5b")).toBe(false);
    expect(assistValueOk("memory_book", "p3.hasBackground", true)).toBe(false);
  });
  it("shows fields that cannot be changed without making them changeable", () => {
    expect(cleanAssistState("memory_book", { "p3.content": "photos", "p3.hasBackground": true })).toEqual({ "p3.content": "photos", "p3.hasBackground": true });
    expect(cleanAssistState("live_card", { music: "generated" })).toEqual({ music: "generated" });
  });
  it("reports only permitted fields to the operator", () => {
    expect(cleanAssistState("create_card", { text: "Hi", token: "secret", x: 50 })).toEqual({ text: "Hi", x: 50 });
  });
});
