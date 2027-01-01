import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { RotateCw, Scaling } from "lucide-react";

import { REF, clamp, isUniform, type Layer, type PhotoLayer, type TextLayer } from "@/lib/card-editor/model";
import { drawCard, fontOf, layerSize, type EditorAssets } from "@/lib/card-editor/render";
import { editorText } from "@/lib/card-editor/i18n";
import type { Lang } from "@/lib/i18n/types";

type Patch = Partial<PhotoLayer> | Partial<TextLayer>;
type Drag = { mode: "move" | "resize" | "rotate"; id: string; pointerId: number; startX: number; startY: number; start: Layer; left: number; top: number; tag: string; moved: boolean };

/** The whole card, fitted into the free space without cropping; mouse and touch edit the layers. */
export function EditorStage({ template, layers, assets, selected, lang, onSelect, onChange, onRemove }: {
  template: HTMLImageElement;
  layers: readonly Layer[];
  assets: EditorAssets;
  selected: string | null;
  lang: Lang;
  onSelect: (id: string | null) => void;
  onChange: (id: string, patch: Patch, tag: string) => void;
  onRemove: (id: string) => void;
}) {
  const area = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const gesture = useRef(0);
  const [space, setSpace] = useState({ w: 0, h: 0 });
  const [fonts, setFonts] = useState(0);

  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSpace({ w: entry.contentRect.width, h: entry.contentRect.height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const aspect = template.naturalWidth / template.naturalHeight;
  const width = Math.floor(Math.max(0, Math.min(space.w, space.h * aspect)));
  const height = Math.floor(width / aspect);
  const scale = width / REF;
  const refHeight = REF / aspect;

  // Redraw once the approved fonts used by the texts (and their glyphs) are ready.
  const fontKey = useMemo(() => layers.filter((l): l is TextLayer => l.kind === "text").map((l) => `${fontOf(l)}|${l.text}`).join("\n"), [layers]);
  useEffect(() => {
    if (!fontKey || !document.fonts) return;
    let cancelled = false;
    void Promise.all(fontKey.split("\n").map((entry) => {
      const [font, ...text] = entry.split("|");
      return document.fonts.load(font ?? "", text.join("|") || "Aa").catch(() => []);
    })).then(() => { if (!cancelled) setFonts((n) => n + 1); });
    return () => { cancelled = true; };
  }, [fontKey]);

  useEffect(() => {
    const el = canvas.current;
    if (!el || width < 1 || height < 1) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(width * ratio);
    const h = Math.round(height * ratio);
    if (el.width !== w) el.width = w;
    if (el.height !== h) el.height = h;
    const ctx = el.getContext("2d");
    if (ctx) drawCard(ctx, { template, width: w, height: h, layers, assets });
  }, [template, layers, assets, width, height, fonts]);
  // Release the drawing surface when the editor closes.
  useEffect(() => () => { const el = canvas.current; if (el) { el.width = 0; el.height = 0; } }, []);

  function begin(event: PointerEvent<HTMLElement>, mode: Drag["mode"], layer: Layer) {
    const box = card.current?.getBoundingClientRect();
    if (!box || drag.current) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    onSelect(layer.id);
    gesture.current += 1;
    drag.current = { mode, id: layer.id, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, start: layer, left: box.left, top: box.top, tag: `gesture:${gesture.current}`, moved: false };
  }
  function move(event: PointerEvent<HTMLElement>) {
    const d = drag.current;
    if (!d || d.pointerId !== event.pointerId || scale <= 0) return;
    if (!d.moved && Math.hypot(event.clientX - d.startX, event.clientY - d.startY) < 3) return;
    d.moved = true;
    const px = (event.clientX - d.left) / scale;
    const py = (event.clientY - d.top) / scale;
    if (d.mode === "move") {
      // The centre stays on the card, so a layer can never be lost outside it.
      onChange(d.id, { x: clamp(d.start.x + (event.clientX - d.startX) / scale, 0, REF), y: clamp(d.start.y + (event.clientY - d.startY) / scale, 0, refHeight) }, d.tag);
      return;
    }
    if (d.mode === "rotate") {
      let degrees = (Math.atan2(py - d.start.y, px - d.start.x) * 180) / Math.PI + 90;
      const snapped = Math.round(degrees / 45) * 45;
      if (Math.abs(degrees - snapped) < 3) degrees = snapped;
      onChange(d.id, { rotation: degrees }, d.tag);
      return;
    }
    const angle = (-d.start.rotation * Math.PI) / 180;
    const dx = px - d.start.x;
    const dy = py - d.start.y;
    const lx = Math.abs(dx * Math.cos(angle) - dy * Math.sin(angle));
    const ly = Math.abs(dx * Math.sin(angle) + dy * Math.cos(angle));
    if (d.start.kind === "photo") {
      const side = 2 * Math.max(lx, ly);
      onChange(d.id, isUniform(d.start.shape) ? { w: side, h: side } : { w: 2 * lx, h: 2 * ly }, d.tag);
    } else {
      const ratio = clamp((2 * lx) / d.start.w, 0.1, 10);
      onChange(d.id, { w: d.start.w * ratio, size: d.start.size * ratio }, d.tag);
    }
  }
  function end(event: PointerEvent<HTMLElement>) {
    if (drag.current?.pointerId === event.pointerId) drag.current = null;
  }
  function keys(event: KeyboardEvent<HTMLElement>, layer: Layer) {
    const step = event.shiftKey ? 20 : 5;
    const by: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const delta = by[event.key];
    if (delta) {
      event.preventDefault();
      onChange(layer.id, { x: clamp(layer.x + delta[0], 0, REF), y: clamp(layer.y + delta[1], 0, refHeight) }, `keys:${layer.id}`);
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      onRemove(layer.id);
    }
  }

  const handle = "absolute grid h-7 w-7 touch-none place-items-center rounded-full border border-primary/50 bg-background text-primary shadow-md";
  return (
    <div ref={area} className="flex h-full min-h-0 w-full min-w-0 items-center justify-center overflow-hidden">
      <div
        ref={card}
        className="relative shrink-0 touch-none select-none"
        style={{ width, height }}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
      >
        <canvas ref={canvas} className="absolute inset-0 h-full w-full rounded-lg shadow-warm" onPointerDown={() => onSelect(null)} />
        {layers.map((layer) => {
          const size = layerSize(layer);
          const active = layer.id === selected;
          return (
            <div
              key={layer.id}
              role="button"
              tabIndex={0}
              aria-label={editorText(layer.kind === "photo" ? "photo" : "text", lang)}
              aria-pressed={active}
              onPointerDown={(event) => begin(event, "move", layer)}
              onKeyDown={(event) => keys(event, layer)}
              onFocus={() => onSelect(layer.id)}
              className={`absolute touch-none outline-offset-2 ${active ? "cursor-move outline-2 outline-dashed outline-primary" : "cursor-pointer outline-hidden"}`}
              style={{ left: (layer.x - size.w / 2) * scale, top: (layer.y - size.h / 2) * scale, width: size.w * scale, height: size.h * scale, transform: `rotate(${layer.rotation}deg)` }}
            >
              {active && (
                <>
                  <span aria-label={editorText("rotate", lang)} title={editorText("rotate", lang)} onPointerDown={(event) => begin(event, "rotate", layer)} className={`${handle} left-1/2 -top-9 -translate-x-1/2 cursor-grab`}>
                    <RotateCw className="h-3.5 w-3.5" />
                  </span>
                  <span aria-label={editorText("resize", lang)} title={editorText("resize", lang)} onPointerDown={(event) => begin(event, "resize", layer)} className={`${handle} -bottom-3.5 -right-3.5 cursor-nwse-resize`}>
                    <Scaling className="h-3.5 w-3.5" />
                  </span>
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
