import { describe, expect, it } from "vitest";
import { acceptsWorkMedia } from "./model";

describe("Greeting Card demonstration formats", () => {
  it("accepts existing images plus MP4 and WebM, but not audio-only files", () => {
    for (const mime of ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif", "video/mp4", "video/webm"]) {
      expect(acceptsWorkMedia("cards", mime)).toBe(true);
    }
    expect(acceptsWorkMedia("cards", "audio/mpeg")).toBe(false);
  });
});