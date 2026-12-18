// Order 30.3. Written with the code; NOT run (the owner asked for no test runs in this order).
import { describe, expect, it } from "vitest";
import { layerUnderMark, markBox, sourceCrop, type MarkLayer } from "./mark-tone";
import { pageMarkFallback, pageMarkLayers } from "@/lib/memory-book/ai-mark";
import type { MemoryBookPage } from "@/lib/memory-book/pages";

const FULL = { x: 0, y: 0, w: 1, h: 1 };

describe("the icon's place", () => {
  it("is 7% of the width, 2.5% from the right and bottom edges", () => {
    const box = markBox(1);
    expect(box.w).toBeCloseTo(0.07);
    expect(box.x + box.w).toBeCloseTo(0.975);
    expect(box.y + box.h).toBeCloseTo(0.975);
  });
  it("is never under 28 px on a small surface", () => {
    expect(markBox(1, 200).w).toBeCloseTo(0.14);
  });
});

describe("what lies under the icon", () => {
  const background: MarkLayer = { url: "bg", box: FULL };
  it("is the page background when no photo reaches the corner", () => {
    const photo: MarkLayer = { url: "photo", box: { x: 0.06, y: 0.06, w: 0.5, h: 0.5 } };
    expect(layerUnderMark([photo, background], markBox(0.75))?.layer.url).toBe("bg");
  });
  it("is the photo that covers the corner", () => {
    const photo: MarkLayer = { url: "photo", box: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 } };
    expect(layerUnderMark([photo, background], markBox(0.75))?.layer.url).toBe("photo");
  });
  it("is nothing on a page without pictures", () => {
    expect(layerUnderMark([], markBox(0.75))).toBeNull();
  });
  it("reads the bottom-right corner of a picture that fills the surface", () => {
    const mark = markBox(1);
    const crop = sourceCrop(background, mark, 1, 1000, 1000);
    expect(crop?.sx).toBeCloseTo(905);
    expect(crop?.sw).toBeCloseTo(70);
  });
});

describe("a Memory Book page", () => {
  const page = (over: Partial<MemoryBookPage>): MemoryBookPage => ({
    pageIndex: 1, content: "photos", layout: null, slots: [], frame: { x: 0, y: 0, scale: 1 }, text: "",
    textDesign: {} as MemoryBookPage["textDesign"], videoMaterialId: null, videoFrame: { x: 10, y: 10, width: 80, height: 45 }, decorations: [], ...over,
  });
  it("has no picture layers without a background and photos, so the icon is black on the plain page", () => {
    const layers = pageMarkLayers({ page: page({}), backgroundUrl: null, photoUrl: () => null });
    expect(layers).toEqual([]);
    expect(pageMarkFallback(layers)).toBe("black");
  });
  it("puts the background under the photos", () => {
    const layers = pageMarkLayers({ page: page({}), backgroundUrl: "leaf", photoUrl: () => null });
    expect(layers.at(-1)?.url).toBe("leaf");
  });
});
