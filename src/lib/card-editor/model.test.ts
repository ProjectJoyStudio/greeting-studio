import { describe, expect, it } from "vitest";
import { addLayer, commit, emptyHistory, MAX_PHOTOS, newPhoto, newText, patchLayer, photoCount, redo, shiftLayer, undo, type Layer } from "./model";

const photos = (n: number) => Array.from({ length: n }, (_, i) => newPhoto(`p${i}`, `a${i}`, 1250, i));

describe("free card editor rules", () => {
  it("allows a card with no photo and never more than four", () => {
    let layers: readonly Layer[] = [];
    expect(photoCount(layers)).toBe(0);
    for (const photo of photos(6)) layers = addLayer(layers, photo);
    expect(MAX_PHOTOS).toBe(4);
    expect(photoCount(layers)).toBe(4);
  });
  it("does not count text blocks against the photo limit", () => {
    let layers: readonly Layer[] = photos(4);
    layers = addLayer(layers, newText("t1", "Hi", "serif", 1250, 0));
    layers = addLayer(layers, newText("t2", "Hi", "serif", 1250, 1));
    expect(layers).toHaveLength(6);
  });
  it("keeps circles and squares undistorted when resized", () => {
    const [photo] = photos(1);
    const resized = patchLayer([photo!], "p0", { w: 300, h: 500 })[0];
    expect(resized).toMatchObject({ w: 300, h: 300 });
  });
  it("moves a layer forward and backward", () => {
    const layers = photos(3);
    expect(shiftLayer(layers, "p0", 1).map((l) => l.id)).toEqual(["p1", "p0", "p2"]);
    expect(shiftLayer(layers, "p0", -1)).toBe(layers);
  });
  it("undoes and redoes editing steps, one step per gesture", () => {
    const [a, b] = photos(2);
    let history = commit(emptyHistory(), [a!], null, 1000);
    history = commit(history, patchLayer(history.present, "p0", { x: 10 }), "drag:1", 2000);
    history = commit(history, patchLayer(history.present, "p0", { x: 20 }), "drag:1", 2100);
    history = commit(history, [...history.present, b!], null, 3000);
    history = undo(history);
    expect(history.present).toHaveLength(1);
    expect(history.present[0]).toMatchObject({ x: 20 });
    history = undo(history);
    expect(history.present[0]).toMatchObject({ x: a!.x });
    history = redo(redo(history));
    expect(history.present).toHaveLength(2);
    expect(redo(history)).toBe(history);
  });
});
