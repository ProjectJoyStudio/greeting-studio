import { describe, expect, it } from "vitest";
import {
  NO_TICKER_TRANSLATION, effectiveTickerText, isoToZonedLocal, nextTickerTranslation, tickerContrast, tickerCurrentTexts,
  tickerFidelityDoubt, tickerLangStateOf, tickerLinkProblem, tickerLocationOf, tickerPendingChanges, tickerPublishable,
  tickerSourceMark, tickerStateOf, tickerTranslationStateOf, tickerTranslationTargets, zonedLocalToIso,
} from "./model";

const at = (iso: string) => Date.parse(iso);

describe("announcement ticker message state", () => {
  const scheduled = { publication: "scheduled" as const, startsAt: "2026-12-20T00:00:00Z", endsAt: "2027-01-05T00:00:00Z", wasPublished: false };
  it("shows a scheduled message only inside its stored period", () => {
    expect(tickerStateOf(scheduled, at("2026-12-19T23:59:00Z"))).toBe("scheduled");
    expect(tickerStateOf(scheduled, at("2026-12-25T12:00:00Z"))).toBe("published");
    expect(tickerStateOf(scheduled, at("2027-01-05T00:00:00Z"))).toBe("finished");
  });
  it("keeps a manually published message until it is unpublished", () => {
    expect(tickerStateOf({ publication: "manual", startsAt: null, endsAt: null, wasPublished: true }, at("2030-01-01T00:00:00Z"))).toBe("published");
  });
  it("tells a never-published draft from an unpublished message", () => {
    expect(tickerStateOf({ publication: "none", startsAt: null, endsAt: null, wasPublished: false }, 0)).toBe("draft");
    expect(tickerStateOf({ publication: "none", startsAt: null, endsAt: null, wasPublished: true }, 0)).toBe("unpublished");
  });
});

describe("announcement ticker texts", () => {
  it("uses the visitor's language, then the fallback language, never an empty translation", () => {
    expect(effectiveTickerText({ en: "Hello 🎄", ru: "  " }, "ru", "en")).toBe("Hello 🎄");
    expect(effectiveTickerText({ en: "Hello", ru: "Привет" }, "ru", "en")).toBe("Привет");
  });
  it("refuses publication without a text in the fallback language", () => {
    expect(tickerPublishable({ ru: "Привет" }, "en")).toBe(false);
    expect(tickerPublishable({ en: "Hi" }, "en")).toBe(true);
  });
});

describe("announcement ticker links", () => {
  it("accepts only paths of this site", () => {
    expect(tickerLinkProblem("/pricing")).toBe(false);
    expect(tickerLinkProblem("/catalog/birthday?x=1")).toBe(false);
    for (const bad of ["javascript:alert(1)", "//evil.example", "https://evil.example", "/\\evil", "/admin/users", "/api/public/x", "pricing", ""]) {
      expect(tickerLinkProblem(bad)).toBe(true);
    }
  });
});

describe("announcement ticker display locations", () => {
  it("groups allowed pages and excludes editors, payment and admin pages", () => {
    expect(tickerLocationOf("/")).toBe("public");
    expect(tickerLocationOf("/catalog/birthday")).toBe("public");
    expect(tickerLocationOf("/dashboard")).toBe("cabinet");
    expect(tickerLocationOf("/dashboard/cards")).toBe("results");
    expect(tickerLocationOf("/dashboard/memory-books/completed")).toBe("results");
    for (const none of ["/admin", "/admin/announcement-ticker", "/studio", "/create-card", "/credits", "/dashboard/credits", "/video-greeting", "/memory-book-create", "/memory-book/share/abc", "/login"]) {
      expect(tickerLocationOf(none)).toBeNull();
    }
  });
});

describe("announcement ticker colours and schedule times", () => {
  it("measures contrast", () => {
    expect(tickerContrast("#000000", "#ffffff")).toBeCloseTo(21, 0);
    expect(tickerContrast("#777777", "#888888")).toBeLessThan(4.5);
  });
  it("converts wall-clock time in a zone across daylight-saving changes", () => {
    expect(zonedLocalToIso("2026-12-24T09:00", "Europe/Berlin")).toBe("2026-12-24T08:00:00.000Z");
    expect(zonedLocalToIso("2026-07-01T09:00", "Europe/Berlin")).toBe("2026-07-01T07:00:00.000Z");
    expect(isoToZonedLocal("2026-07-01T07:00:00.000Z", "Europe/Berlin")).toBe("2026-07-01T09:00");
    expect(zonedLocalToIso("2026-02-31T09:00", "Europe/Berlin")).toBeNull();
    expect(zonedLocalToIso("2026-12-24T09:00", "Not/AZone")).toBeNull();
  });
});

describe("announcement ticker translations from the Russian text", () => {
  const ru = "Скидка 50% до 31 декабря 🎄";
  const auto = { source: tickerSourceMark(ru), origin: "auto" as const };
  const translated = { texts: { ru, en: "50% off until December 31 🎄", de: "50 % Rabatt bis 31. Dezember 🎄" }, translation: { langs: { en: auto, de: auto }, failure: null } };

  it("marks a translation of an earlier Russian text as outdated and leaves it out of what is published", () => {
    const texts = { ...translated.texts, ru: "Скидка 30% до 15 января 🎄" };
    const record = nextTickerTranslation(translated, texts, []);
    expect(tickerLangStateOf(texts, record, "en")).toBe("outdated");
    expect(tickerCurrentTexts(texts, record)).toEqual({ ru: texts.ru });
    expect(tickerTranslationStateOf({ texts, translation: record, translating: false })).toBe("outdated");
  });
  it("refreshes outdated automatic translations but keeps a hand-corrected one until replacement is asked for", () => {
    const corrected = { ...translated.texts, de: "50 % Rabatt nur bis zum 31. Dezember 🎄" };
    const afterCorrection = nextTickerTranslation(translated, corrected, []);
    expect(afterCorrection.langs.de?.origin).toBe("manual");
    const texts = { ...corrected, ru: "Скидка 30% до 15 января 🎄" };
    const record = nextTickerTranslation({ texts: corrected, translation: afterCorrection }, texts, []);
    expect(tickerTranslationTargets(texts, record, null, false)).toEqual(["en", "uk", "pl", "fr"]);
    expect(tickerTranslationTargets(texts, record, ["de"], true)).toEqual(["de"]);
  });
  it("does not send an unchanged, fully translated text again", () => {
    const full = { ru, en: "a", uk: "b", pl: "c", de: "d", fr: "e" };
    const record = { langs: { en: auto, uk: auto, pl: auto, de: auto, fr: auto }, failure: null };
    expect(tickerTranslationTargets(full, record, null, false)).toEqual([]);
    expect(tickerTranslationStateOf({ texts: full, translation: record, translating: false })).toBe("ready");
  });
  it("treats a translation the administrator keeps as belonging to the new Russian text", () => {
    const texts = { ...translated.texts, ru: "Скидка 50% до 31 декабря! 🎄" };
    const record = nextTickerTranslation(translated, texts, ["en"]);
    expect(tickerLangStateOf(texts, record, "en")).toBe("ready");
    expect(tickerLangStateOf(texts, record, "de")).toBe("outdated");
  });
  it("reports a failed attempt only for the Russian text it was made for", () => {
    const failure = { source: tickerSourceMark(ru), langs: ["en" as const], code: "unavailable" };
    expect(tickerTranslationStateOf({ texts: { ru }, translation: { langs: {}, failure }, translating: false })).toBe("failed");
    expect(tickerTranslationStateOf({ texts: { ru: "Новый текст" }, translation: { langs: {}, failure }, translating: false })).toBe("not_translated");
  });
  it("leaves messages without a Russian text as they were", () => {
    expect(tickerTranslationStateOf({ texts: { en: "Hello" }, translation: NO_TICKER_TRANSLATION, translating: false })).toBe("not_needed");
    expect(tickerCurrentTexts({ en: "Hello", de: "Hallo" }, NO_TICKER_TRANSLATION)).toEqual({ en: "Hello", de: "Hallo" });
  });
  it("flags a translation whose numbers or emoji differ from the source", () => {
    expect(tickerFidelityDoubt(ru, "50% off until December 31 🎄")).toBe(false);
    expect(tickerFidelityDoubt(ru, "15% off until December 31 🎄")).toBe(true);
    expect(tickerFidelityDoubt(ru, "50% off until December 31")).toBe(true);
  });
  it("shows an edit of a published message as waiting for publication", () => {
    const published = { ...translated, linkPath: null, publishedTexts: { ...translated.texts }, publishedLink: null };
    expect(tickerPendingChanges(published)).toBe(false);
    expect(tickerPendingChanges({ ...published, texts: { ...published.texts, ru: "Другой текст" } })).toBe(true);
    expect(tickerPendingChanges({ ...published, publishedTexts: null })).toBe(false);
  });
});
