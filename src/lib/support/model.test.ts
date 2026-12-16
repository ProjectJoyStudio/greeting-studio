import { describe, expect, it } from "vitest";
import { detectSupportFile, safeSupportPage, supportContextFor } from "./model";

const bytes = (...values: number[]) => new Uint8Array(values);
const text = (value: string) => new TextEncoder().encode(value);

describe("support attachments", () => {
  it("accepts a file by its content, not by its name", () => {
    expect(detectSupportFile(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0), "photo.txt")?.type).toBe("image/png");
    expect(detectSupportFile(bytes(0xff, 0xd8, 0xff, 0xe0), "a.bin")?.type).toBe("image/jpeg");
    expect(detectSupportFile(text("%PDF-1.7"), "doc")?.type).toBe("application/pdf");
  });
  it("refuses other content even when the name looks allowed", () => {
    expect(detectSupportFile(text("<html><script>1</script>"), "page.png")).toBeNull();
    expect(detectSupportFile(bytes(0x4d, 0x5a, 0x90, 0x00), "tool.pdf")).toBeNull();
    expect(detectSupportFile(bytes(0x61, 0x00, 0x62), "notes.txt")).toBeNull();
    expect(detectSupportFile(text("<svg/>"), "image.svg")).toBeNull();
  });
  it("accepts plain text only as .txt or .log", () => {
    expect(detectSupportFile(text("error at step 2"), "log.txt")?.type).toContain("text/plain");
    expect(detectSupportFile(text("error at step 2"), "log.html")).toBeNull();
  });
});

describe("support request context", () => {
  it("never keeps tokens or query strings", () => {
    expect(safeSupportPage("/gift/abcdefghijklmnopqrstuvwxyz0123456789")).toBe("/gift/…");
    const context = supportContextFor("/gift/abcdefghijklmnopqrstuvwxyz0123456789", { token: "secret", code: "123" });
    expect(JSON.stringify(context)).not.toContain("secret");
    expect(context.section).toBe("gift_card");
  });
  it("links the request to the open project and error reference", () => {
    const id = "11111111-2222-3333-4444-555555555555";
    expect(supportContextFor("/memory-book-create", { book: id }).project).toBe(id);
    expect(supportContextFor("/live-editor/" + id, {}).generation).toBe(id);
    expect(supportContextFor("/", {}, "PJ-A7K4F2").error).toBe("PJ-A7K4F2");
    expect(supportContextFor("/", {}, "not-an-id").error).toBeUndefined();
  });
});
