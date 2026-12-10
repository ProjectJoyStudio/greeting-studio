import { describe, expect, it } from "vitest";
import {
  effectiveTickerText, isoToZonedLocal, tickerContrast, tickerLinkProblem, tickerLocationOf,
  tickerPublishable, tickerStateOf, zonedLocalToIso,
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
