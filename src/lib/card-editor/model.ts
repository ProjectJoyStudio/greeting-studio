// The free "Create Your Own Card" editor: pure editing rules. Everything here lives
// only in the visitor's browser memory; nothing is sent to or stored on a server.

/** The card is REF units wide whatever the template's pixel size, so a composition keeps its place on any screen. */
export const REF = 1000;
export const MAX_PHOTOS = 4;
export const HISTORY_LIMIT = 100;

export type PhotoShape = "circle" | "oval" | "square" | "rect";
export const PHOTO_SHAPES: readonly PhotoShape[] = ["circle", "oval", "square", "rect"];
export type TextAlign = "left" | "center" | "right";

interface LayerBase {
  id: string;
  /** Centre, in card units. */
  x: number;
  y: number;
  rotation: number;
  /** 0..1 */
  opacity: number;
}
export interface PhotoLayer extends LayerBase {
  kind: "photo";
  /** Key of the picture held in browser memory. */
  asset: string;
  shape: PhotoShape;
  w: number;
  h: number;
  /** Cropping: the photo always covers its frame in its own proportions. */
  zoom: number;
  panX: number;
  panY: number;
  borderColor: string;
  borderWidth: number;
}
export interface TextLayer extends LayerBase {
  kind: "text";
  text: string;
  font: string;
  size: number;
  color: string;
  align: TextAlign;
  /** Width of the text block; lines wrap inside it. */
  w: number;
  shadow: boolean;
  outline: boolean;
  outlineColor: string;
  outlineWidth: number;
}
export type Layer = PhotoLayer | TextLayer;

export const isUniform = (shape: PhotoShape) => shape === "circle" || shape === "square";
export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
export const photoCount = (layers: readonly Layer[]) => layers.filter((l) => l.kind === "photo").length;
export const canAddPhoto = (layers: readonly Layer[]) => photoCount(layers) < MAX_PHOTOS;

export function newPhoto(id: string, asset: string, refHeight: number, index: number): PhotoLayer {
  const size = Math.round(Math.min(REF, refHeight) * 0.36);
  return {
    id, kind: "photo", asset, shape: "circle", w: size, h: size,
    x: clamp(REF / 2 + (index - 1.5) * 40, size / 2, REF - size / 2), y: clamp(refHeight * 0.4 + index * 30, 0, refHeight),
    rotation: 0, opacity: 1, zoom: 1, panX: 0, panY: 0, borderColor: "#ffffff", borderWidth: 8,
  };
}
export function newText(id: string, text: string, font: string, refHeight: number, index: number): TextLayer {
  return {
    id, kind: "text", text, font, size: 64, color: "#ffffff", align: "center", w: 760,
    x: REF / 2, y: clamp(refHeight * 0.78 - index * 90, 60, refHeight - 60), rotation: 0, opacity: 1,
    shadow: true, outline: false, outlineColor: "#000000", outlineWidth: 4,
  };
}

/** A fifth photo is never added: the list comes back unchanged. */
export function addLayer(layers: readonly Layer[], layer: Layer): readonly Layer[] {
  if (layer.kind === "photo" && !canAddPhoto(layers)) return layers;
  return [...layers, layer];
}
export function removeLayer(layers: readonly Layer[], id: string): readonly Layer[] {
  return layers.filter((l) => l.id !== id);
}
export function patchLayer(layers: readonly Layer[], id: string, patch: Partial<PhotoLayer> | Partial<TextLayer>): readonly Layer[] {
  return layers.map((l) => (l.id === id ? normalize({ ...l, ...patch } as Layer) : l));
}
/** +1 brings the layer one step forward, -1 sends it one step back. */
export function shiftLayer(layers: readonly Layer[], id: string, step: 1 | -1): readonly Layer[] {
  const from = layers.findIndex((l) => l.id === id);
  const to = from + step;
  if (from < 0 || to < 0 || to >= layers.length) return layers;
  const next = [...layers];
  const [moved] = next.splice(from, 1);
  if (!moved) return layers;
  next.splice(to, 0, moved);
  return next;
}
function normalize(layer: Layer): Layer {
  const base = { rotation: ((layer.rotation + 540) % 360) - 180, opacity: clamp(layer.opacity, 0.05, 1) };
  if (layer.kind === "photo") {
    const w = clamp(layer.w, 40, REF * 2);
    const h = isUniform(layer.shape) ? w : clamp(layer.h, 40, REF * 3);
    return { ...layer, ...base, w, h, zoom: clamp(layer.zoom, 1, 5), panX: clamp(layer.panX, -1, 1), panY: clamp(layer.panY, -1, 1), borderWidth: clamp(layer.borderWidth, 0, Math.min(w, h) / 3) };
  }
  return { ...layer, ...base, size: clamp(layer.size, 12, 400), w: clamp(layer.w, 80, REF * 2), outlineWidth: clamp(layer.outlineWidth, 1, 30) };
}

export interface History {
  past: (readonly Layer[])[];
  present: readonly Layer[];
  future: (readonly Layer[])[];
  /** Consecutive steps of one gesture or one slider count as a single undo step. */
  tag: string | null;
  at: number;
}
export const emptyHistory = (): History => ({ past: [], present: [], future: [], tag: null, at: 0 });

export function commit(history: History, next: readonly Layer[], tag: string | null, now: number): History {
  if (next === history.present) return history;
  if (tag !== null && tag === history.tag && now - history.at < 1500 && history.past.length > 0) {
    return { ...history, present: next, future: [], at: now };
  }
  return { past: [...history.past, history.present].slice(-HISTORY_LIMIT), present: next, future: [], tag, at: now };
}
export function undo(history: History): History {
  const previous = history.past[history.past.length - 1];
  if (!previous) return history;
  return { past: history.past.slice(0, -1), present: previous, future: [history.present, ...history.future], tag: null, at: 0 };
}
export function redo(history: History): History {
  const next = history.future[0];
  if (!next) return history;
  return { past: [...history.past, history.present], present: next, future: history.future.slice(1), tag: null, at: 0 };
}
