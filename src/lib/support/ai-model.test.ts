import { describe, expect, it } from "vitest";
import { clipReply, customerIntent, matchFaq, parseAiReply, rankArticles, redactForAi, type KbEntry } from "./ai-model";

const faq = (id: string, title: string, body: string, keywords = ""): KbEntry => ({ id, kind: "faq", product: "general", language: "en", title, body, keywords });

describe("AI support assistant rules", () => {
  it("answers from an approved FAQ only on a reliable match", () => {
    const faqs = [faq("a", "How do I download my greeting card?", "Open My cards and press Download."), faq("b", "How long is a Memory Book stored?", "See the storage page.")];
    expect(matchFaq("how can I download my greeting card", faqs)?.id).toBe("a");
    expect(matchFaq("my card looks blurry after I changed the font and the music stopped, what happened", faqs)).toBeNull();
    expect(matchFaq("hello", faqs)).toBeNull();
  });

  it("does not choose between two equally fitting FAQ answers", () => {
    const faqs = [faq("a", "Download greeting card", "One."), faq("b", "Download greeting card", "Two.")];
    expect(matchFaq("download greeting card", faqs)).toBeNull();
  });

  it("sends requests for a person, money matters and error references to a person", () => {
    expect(customerIntent("I want to talk to a person")).toBe("customer_request");
    expect(customerIntent("Позовите оператора")).toBe("customer_request");
    expect(customerIntent("Please refund my credits")).toBe("sensitive");
    expect(customerIntent("Ich möchte eine Beschwerde einreichen")).toBe("sensitive");
    expect(customerIntent("I see error PJ-AB12CD")).toBe("technical");
    expect(customerIntent("How do I change the font?")).toBeNull();
  });

  it("finds no knowledge for an unrelated question", () => {
    const entries = [faq("a", "How do I download my greeting card?", "Open My cards and press Download.")];
    expect(rankArticles("what is the weather tomorrow", entries, 3000, null, "en")).toEqual([]);
    expect(rankArticles("download card", entries, 3000, null, "en").map((e) => e.id)).toEqual(["a"]);
  });

  it("removes personal identifiers before text leaves the site", () => {
    const out = redactForAi("Write to anna@example.com or +49 170 1234567, see https://example.com/x?token=1");
    expect(out).not.toContain("anna@example.com");
    expect(out).not.toContain("1234567");
    expect(out).not.toContain("token=1");
  });

  it("treats an unclear model result as a hand-over", () => {
    const knowledge = [faq("a", "Download", "Use https://projectjoy.example/help to read more.")];
    expect(parseAiReply("Sure! Here is the answer.", 500, knowledge)).toEqual({ action: "handover", reason: "uncertain" });
    expect(parseAiReply('{"action":"handover","reason":"human"}', 500, knowledge)).toEqual({ action: "handover", reason: "customer_request" });
    expect(parseAiReply('{"action":"answer","reply":"See https://evil.example/login"}', 500, knowledge)).toEqual({ action: "handover", reason: "uncertain" });
    expect(parseAiReply('{"action":"answer","reply":"Open My cards and press Download."}', 500, knowledge)).toEqual({ action: "answer", reply: "Open My cards and press Download." });
  });

  it("keeps an answer within the configured length", () => {
    const text = `${"First sentence here. ".repeat(10)}Last`;
    expect(clipReply(text, 100).length).toBeLessThanOrEqual(100);
  });
});
