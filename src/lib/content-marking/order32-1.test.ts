// Order 32.1: decoration never puts the icon on a composed page by itself, text is laid out
// line by line for the icon's colour, a catalog link needs an identical fingerprint of a
// generated picture, and an estimate exists only where usage and a rate are both recorded.
import { describe, expect, it } from "vitest";
import { estimateRun, ratesSchema } from "./admin-model";
import { pickCatalogSource, sha256Of, type CatalogCandidate } from "./catalog-origins";
import { PARTIAL_SHARE, flatLuminancesUnder, markBox, textMarkLayers } from "./mark-tone";
import { needsVisibleDisclosure, pageNeedsDisclosure } from "./model";
import { notifPayloadIsFinancial, notifRange, readNotifSearch } from "@/lib/admin/notifications";

describe("the visible icon of a composed Memory Book page", () => {
  it("is not shown for generated decoration alone (background, design, frame, ornament)", () => {
    expect(pageNeedsDisclosure([{ role: "decoration", discloses: true }, { role: "decoration", discloses: true }])).toBe(false);
  });
  it("is not shown for a family photo on a generated background", () => {
    expect(pageNeedsDisclosure([{ role: "decoration", discloses: true }, { role: "content", discloses: false }])).toBe(false);
  });
  it("is shown when a photo or film placed in the page needs the disclosure", () => {
    expect(pageNeedsDisclosure([{ role: "decoration", discloses: false }, { role: "content", discloses: true }])).toBe(true);
  });
  it("is not shown on an empty page", () => {
    expect(pageNeedsDisclosure([])).toBe(false);
  });
  it("leaves the central rule for a file shown by itself unchanged", () => {
    expect(needsVisibleDisclosure({ origin: "ai_generated", uncertain: false, media: "image" })).toBe(true);
    expect(needsVisibleDisclosure({ origin: "unknown", uncertain: false, media: "image" })).toBe(false);
  });
});

describe("the origin link of a historical catalog picture", () => {
  const sha = "a".repeat(64);
  const other = "b".repeat(64);
  const candidate = (over: Partial<CatalogCandidate>): CatalogCandidate => ({ kind: "draft", id: "d1", generated: true, sha256: sha, proof: "computed_sha256", ...over });
  it("reads a stored checksum only in the form storage writes it", () => {
    expect(sha256Of(`sha256:${sha.toUpperCase()}`)).toBe(sha);
    expect(sha256Of(sha)).toBeNull();
    expect(sha256Of(null)).toBeNull();
  });
  it("is established by an identical fingerprint of a generated picture", () => {
    expect(pickCatalogSource(sha, [candidate({})])).toEqual({ kind: "draft", id: "d1", proof: "computed_sha256" });
  });
  it("prefers a fingerprint storage recorded", () => {
    expect(pickCatalogSource(sha, [candidate({}), candidate({ kind: "card", id: "c1", proof: "recorded_sha256" })])?.id).toBe("c1");
  });
  it("is not established by the same size alone, a different file or a missing fingerprint", () => {
    expect(pickCatalogSource(sha, [candidate({ sha256: null, proof: null })])).toBeNull();
    expect(pickCatalogSource(sha, [candidate({ sha256: other })])).toBeNull();
    expect(pickCatalogSource(null, [candidate({})])).toBeNull();
  });
  it("is not established when the identical file is not recorded as generated", () => {
    expect(pickCatalogSource(sha, [candidate({ generated: false })])).toBeNull();
    expect(pickCatalogSource(sha, [candidate({}), candidate({ id: "d2", generated: false })])).toBeNull();
  });
});

describe("estimated marking cost", () => {
  it("is the rate times the recorded usage of its billing unit", () => {
    expect(estimateRun({ rate: 0.02, currency: "USD", unit: "file" }, { bytes: null, ms: null })).toBe(0.02);
    expect(estimateRun({ rate: 0.5, currency: "USD", unit: "megabyte" }, { bytes: 2 * 1_048_576, ms: 10 })).toBeCloseTo(1);
    expect(estimateRun({ rate: 0.6, currency: "EUR", unit: "minute" }, { bytes: 1, ms: 30_000 })).toBeCloseTo(0.3);
  });
  it("stays unknown when the usage it needs was not recorded", () => {
    expect(estimateRun({ rate: 0.5, currency: "USD", unit: "megabyte" }, { bytes: null, ms: 10 })).toBeNull();
    expect(estimateRun({ rate: 0.5, currency: "USD", unit: "minute" }, { bytes: 10, ms: null })).toBeNull();
  });
  it("accepts only a rate, a three-letter currency and a known billing unit", () => {
    expect(ratesSchema.safeParse({ "pj.icon": { rate: 0.01, currency: "USD", unit: "file" } }).success).toBe(true);
    expect(ratesSchema.safeParse({ "pj.icon": { rate: -1, currency: "USD", unit: "file" } }).success).toBe(false);
    expect(ratesSchema.safeParse({ "pj.icon": { rate: 1, currency: "usd", unit: "file" } }).success).toBe(false);
    expect(ratesSchema.safeParse({ "pj.icon": { rate: 1, currency: "USD", unit: "second" } }).success).toBe(false);
    expect(ratesSchema.safeParse({ "pj.icon": { rate: 1, currency: "USD", unit: "file", limit: 5 } }).success).toBe(false);
  });
});

describe("text under the icon", () => {
  const design = { x: 50, y: 50, width: 80, fontSize: 5, color: "#ffffff", align: "center" as const };
  it("is one layer per line, and none for an empty text", () => {
    expect(textMarkLayers("  ", design, 1)).toEqual([]);
    const layers = textMarkLayers("Happy\nBirthday", design, 1);
    expect(layers).toHaveLength(2);
    expect(layers.every((l) => l.partial && l.colour === "#ffffff")).toBe(true);
    expect(layers[0]!.box.y).toBeLessThan(layers[1]!.box.y);
  });
  it("adds the plate behind the text below the lines, see-through when it is translucent", () => {
    const layers = textMarkLayers("Hello", { ...design, background: true, backgroundColor: "#000000", backgroundOpacity: 0.4 }, 1);
    const plate = layers.at(-1)!;
    expect(plate.colour).toBe("#000000");
    expect(plate.partial).toBe(true);
    expect(plate.strength).toBeCloseTo(0.4);
  });
  it("does not count text that lies away from the icon", () => {
    const top = textMarkLayers("Hello", { ...design, y: 10 }, 1);
    expect(flatLuminancesUnder(top, markBox(1))).toEqual([]);
    expect(PARTIAL_SHARE).toBeGreaterThan(0);
  });
});

describe("the administrative notification list", () => {
  it("keeps only known filters from the address", () => {
    expect(readNotifSearch({ status: "delivered", channel: "in_app", type: "live_card.ready", page: "3", tab: "stats" }))
      .toEqual({ status: "delivered", channel: "in_app", type: "live_card.ready", page: 3, tab: "stats" });
    expect(readNotifSearch({ status: "draft", channel: "telegram", type: "a b", page: 1, from: "yesterday" })).toEqual({});
  });
  it("turns a date range into whole days", () => {
    expect(notifRange("2026-12-01", "2026-12-31")).toEqual({ from: "2026-12-01T00:00:00.000Z", to: "2027-01-01T00:00:00.000Z" });
    expect(notifRange(undefined, undefined)).toEqual({ from: null, to: null });
  });
  it("treats marking expense warnings as financial details", () => {
    expect(notifPayloadIsFinancial("content_marking.expense_warning")).toBe(true);
    expect(notifPayloadIsFinancial("live_card.ready")).toBe(false);
  });
});
