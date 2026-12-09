import { describe, expect, it } from "vitest";
import { MAX_WAIT_SECONDS, MIN_WAIT_SECONDS, WAIT_LIMITS, validWaitSeconds, waitLimitRows } from "./wait-limits";

const hours = (id: string) => (WAIT_LIMITS.find((d) => d.functionId === id)?.approvedSeconds ?? 0) / 3600;

describe("approved waiting limits", () => {
  it("gives images, animations, scenes, films and Memory Book six hours", () => {
    for (const id of [
      "greeting_cards.image", "live_cards.start_image", "live_cards.animation",
      "personal_video.start_scene", "personal_video.final_video",
      "memory_book.cover", "memory_book.leaf_design",
    ]) expect(hours(id)).toBe(6);
  });

  it("gives speech two hours and greeting texts one hour", () => {
    expect(hours("personal_video.voice")).toBe(2);
    expect(hours("personal_video.transcription")).toBe(2);
    expect(hours("greeting_cards.greeting_text")).toBe(1);
    expect(hours("personal_video.greeting_text")).toBe(1);
    expect(hours("personal_video.greeting_shorten")).toBe(1);
  });

  it("keeps music at six hours as a future-only entry", () => {
    const music = WAIT_LIMITS.filter((d) => d.functionId.startsWith("shared_music."));
    expect(music.length).toBe(2);
    for (const def of music) expect(def).toMatchObject({ approvedSeconds: 6 * 3600, futureOnly: true });
  });

  it("accepts only whole seconds inside the allowed range", () => {
    expect(validWaitSeconds(MIN_WAIT_SECONDS)).toBe(MIN_WAIT_SECONDS);
    expect(validWaitSeconds(MIN_WAIT_SECONDS - 1)).toBeNull();
    expect(validWaitSeconds(MAX_WAIT_SECONDS + 1)).toBeNull();
    expect(validWaitSeconds(3600.5)).toBeNull();
    expect(validWaitSeconds("3600")).toBeNull();
  });

  it("falls back to the approved value when nothing valid is stored", () => {
    const rows = waitLimitRows({ "personal_video.voice": 10, "greeting_cards.image": 7200 });
    expect(rows.find((r) => r.functionId === "personal_video.voice")?.seconds).toBe(2 * 3600);
    expect(rows.find((r) => r.functionId === "greeting_cards.image")?.seconds).toBe(7200);
  });
});
