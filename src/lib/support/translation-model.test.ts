import { describe, expect, it } from "vitest";
import { estimatedCost, needsTranslation, protectText, restoreText } from "./translation-model";

describe("support translation rules", () => {
  it("keeps links, request references, identifiers and error codes untouched", () => {
    const text = "See https://example.com/a?b=1&c=2, request SUP-100001, error PJ-AB12CD, project 123e4567-e89b-12d3-a456-426614174000.";
    const { xml, tokens } = protectText(text);
    expect(tokens).toEqual(["https://example.com/a?b=1&c=2", "SUP-100001", "PJ-AB12CD", "123e4567-e89b-12d3-a456-426614174000"]);
    expect(xml).toContain("<x>https://example.com/a?b=1&amp;c=2</x>,");
    expect(restoreText(xml, tokens)).toBe(text);
  });
  it("escapes markup in the original and restores it", () => {
    const { xml, tokens } = protectText("a < b & c > d");
    expect(xml).toBe("a &lt; b &amp; c &gt; d");
    expect(restoreText(xml, tokens)).toBe("a < b & c > d");
  });
  it("rejects a translation that lost a protected part", () => {
    expect(restoreText("Siehe Anfrage", ["SUP-100001"])).toBeNull();
  });
  it("does not translate when the languages match", () => {
    expect(needsTranslation("Здравствуйте, не открывается открытка", "ru", "ru")).toBe(false);
    expect(needsTranslation("Hello, my card does not open", "en", "en")).toBe(false);
  });
  it("translates when the languages differ or the alphabet contradicts the declared language", () => {
    expect(needsTranslation("Hello, my card does not open", "en", "ru")).toBe(true);
    expect(needsTranslation("Hello, my card does not open", "ru", "ru")).toBe(true);
    expect(needsTranslation("Не открывается открытка", "en", "en")).toBe(true);
    expect(needsTranslation("Hello", null, "en")).toBe(true);
  });
  it("sends nothing when there are no words", () => {
    expect(needsTranslation("https://example.com SUP-100001 12345 🙂", "en", "ru")).toBe(false);
  });
  it("shows a cost only with an entered price", () => {
    expect(estimatedCost(250_000, null)).toBeNull();
    expect(estimatedCost(250_000, 20)).toBe(5);
  });
  it("tells Russian and Ukrainian apart by their own letters", () => {
    // A Ukrainian message from a customer whose site language is Russian, read in Russian.
    expect(needsTranslation("Дякую, але мій проєкт не відкривається", "ru", "ru")).toBe(true);
    // A Russian message declared as Ukrainian, read in Russian: nothing is sent.
    expect(needsTranslation("Это мой первый вопрос, объясните", "uk", "ru")).toBe(false);
    // No distinguishing letters: the declared language decides as before.
    expect(needsTranslation("Привет", "ru", "ru")).toBe(false);
  });
});
