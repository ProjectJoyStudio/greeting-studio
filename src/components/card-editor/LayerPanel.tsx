import type { ReactNode } from "react";
import { AlignCenter, AlignLeft, AlignRight, ArrowDownToLine, ArrowUpToLine, Circle, Egg, RectangleHorizontal, RefreshCw, Square, Trash2 } from "lucide-react";

import { Slider } from "@/components/ui/slider";
import { CARD_FONTS } from "@/lib/greeting-card/types";
import { REF, isUniform, type Layer, type PhotoLayer, type PhotoShape, type TextAlign, type TextLayer } from "@/lib/card-editor/model";
import { editorText, type EditorTextKey } from "@/lib/card-editor/i18n";
import type { Lang } from "@/lib/i18n/types";

type Patch = Partial<PhotoLayer> | Partial<TextLayer>;
const SHAPE_ICONS: Record<PhotoShape, typeof Circle> = { circle: Circle, oval: Egg, square: Square, rect: RectangleHorizontal };
const ALIGN_ICONS: Record<TextAlign, typeof AlignLeft> = { left: AlignLeft, center: AlignCenter, right: AlignRight };
const chip = (on: boolean) => `inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition ${on ? "border-primary/50 bg-primary/10 text-primary" : "border-border bg-background text-foreground/80 hover:border-primary/40"}`;

function Row({ label, value, children }: { label: string; value?: string; children: ReactNode }) {
  return (
    <div className="grid gap-1.5 text-xs">
      <span className="flex justify-between text-muted-foreground"><span>{label}</span>{value && <span className="tabular-nums">{value}</span>}</span>
      {children}
    </div>
  );
}
function Range({ label, value, min, max, step, show, onChange }: { label: string; value: number; min: number; max: number; step: number; show?: string; onChange: (value: number) => void }) {
  return (
    <Row label={label} value={show ?? String(Math.round(value))}>
      <Slider aria-label={label} value={[value]} min={min} max={max} step={step} onValueChange={([next]) => { if (next !== undefined) onChange(next); }} className="py-1.5" />
    </Row>
  );
}
function Colour({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
      {label}
      <input type="color" value={value} onChange={(event) => onChange(event.target.value)} className="h-8 w-12 cursor-pointer rounded border border-border bg-background p-0.5" />
    </label>
  );
}

/** Contextual settings of the selected photo or text block. */
export function LayerPanel({ layer, lang, refHeight, onPatch, onRemove, onShift, onReplace }: {
  layer: Layer;
  lang: Lang;
  refHeight: number;
  onPatch: (patch: Patch, field: string) => void;
  onRemove: () => void;
  onShift: (step: 1 | -1) => void;
  onReplace: () => void;
}) {
  const L = (key: EditorTextKey) => editorText(key, lang);
  const percent = (value: number) => `${Math.round(value * 100)}%`;
  const common = (
    <>
      <Range label={L("rotation")} value={layer.rotation} min={-180} max={180} step={1} show={`${Math.round(layer.rotation)}°`} onChange={(rotation) => onPatch({ rotation }, "rotation")} />
      <Range label={L("opacity")} value={layer.opacity} min={0.05} max={1} step={0.05} show={percent(layer.opacity)} onChange={(opacity) => onPatch({ opacity }, "opacity")} />
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => onShift(1)} className={chip(false)}><ArrowUpToLine className="h-3.5 w-3.5" />{L("forward")}</button>
        <button type="button" onClick={() => onShift(-1)} className={chip(false)}><ArrowDownToLine className="h-3.5 w-3.5" />{L("backward")}</button>
        <button type="button" onClick={onRemove} className="inline-flex items-center gap-1.5 rounded-full border border-destructive/40 px-3 py-1.5 text-xs text-destructive transition hover:bg-destructive/10"><Trash2 className="h-3.5 w-3.5" />{L(layer.kind === "photo" ? "deletePhoto" : "deleteText")}</button>
      </div>
    </>
  );

  if (layer.kind === "photo") {
    return (
      <div className="grid gap-4">
        <Row label={L("shape")}>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(SHAPE_ICONS) as PhotoShape[]).map((shape) => {
              const Icon = SHAPE_ICONS[shape];
              return (
                <button key={shape} type="button" aria-pressed={layer.shape === shape} onClick={() => onPatch({ shape, ...(isUniform(shape) ? { h: layer.w } : shape !== layer.shape && isUniform(layer.shape) ? { h: Math.round(layer.w * (shape === "oval" ? 1.3 : 0.75)) } : {}) }, "shape")} className={chip(layer.shape === shape)}>
                  <Icon className="h-3.5 w-3.5" />{L(shape)}
                </button>
              );
            })}
          </div>
        </Row>
        <button type="button" onClick={onReplace} className={`${chip(false)} justify-self-start`}><RefreshCw className="h-3.5 w-3.5" />{L("replace")}</button>
        <Range label={isUniform(layer.shape) ? L("size") : L("width")} value={layer.w} min={40} max={REF} step={5} onChange={(w) => onPatch(isUniform(layer.shape) ? { w, h: w } : { w }, "w")} />
        {!isUniform(layer.shape) && <Range label={L("height")} value={layer.h} min={40} max={Math.round(refHeight)} step={5} onChange={(h) => onPatch({ h }, "h")} />}
        <Range label={L("zoom")} value={layer.zoom} min={1} max={5} step={0.05} show={percent(layer.zoom)} onChange={(zoom) => onPatch({ zoom }, "zoom")} />
        <Range label={L("panX")} value={layer.panX} min={-1} max={1} step={0.02} show={percent(layer.panX)} onChange={(panX) => onPatch({ panX }, "panX")} />
        <Range label={L("panY")} value={layer.panY} min={-1} max={1} step={0.02} show={percent(layer.panY)} onChange={(panY) => onPatch({ panY }, "panY")} />
        <Range label={L("border")} value={layer.borderWidth} min={0} max={60} step={1} onChange={(borderWidth) => onPatch({ borderWidth }, "borderWidth")} />
        <Colour label={L("borderColor")} value={layer.borderColor} onChange={(borderColor) => onPatch({ borderColor }, "borderColor")} />
        {common}
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      <Row label={L("greeting")}>
        <textarea value={layer.text} rows={3} maxLength={600} onChange={(event) => onPatch({ text: event.target.value }, "text")} className="w-full resize-none rounded-md border border-border bg-background px-3 py-2 text-sm outline-hidden focus:border-primary/60" />
      </Row>
      <Row label={L("font")}>
        <select value={layer.font} onChange={(event) => onPatch({ font: event.target.value }, "font")} className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm" style={{ fontFamily: layer.font }}>
          {CARD_FONTS.map((font) => <option key={font.value} value={font.value} style={{ fontFamily: font.value }}>{font.label}</option>)}
        </select>
      </Row>
      <Range label={L("fontSize")} value={layer.size} min={12} max={300} step={1} onChange={(size) => onPatch({ size }, "size")} />
      <Range label={L("width")} value={layer.w} min={80} max={REF} step={5} onChange={(w) => onPatch({ w }, "w")} />
      <Colour label={L("color")} value={layer.color} onChange={(color) => onPatch({ color }, "color")} />
      <Row label={L("align")}>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(ALIGN_ICONS) as TextAlign[]).map((align) => {
            const Icon = ALIGN_ICONS[align];
            return <button key={align} type="button" aria-pressed={layer.align === align} aria-label={L(align)} title={L(align)} onClick={() => onPatch({ align }, "align")} className={chip(layer.align === align)}><Icon className="h-3.5 w-3.5" /></button>;
          })}
        </div>
      </Row>
      <div className="flex flex-wrap gap-2">
        <button type="button" aria-pressed={layer.shadow} onClick={() => onPatch({ shadow: !layer.shadow }, "shadow")} className={chip(layer.shadow)}>{L("shadow")}</button>
        <button type="button" aria-pressed={layer.outline} onClick={() => onPatch({ outline: !layer.outline }, "outline")} className={chip(layer.outline)}>{L("outline")}</button>
      </div>
      {layer.outline && (
        <>
          <Range label={L("outlineWidth")} value={layer.outlineWidth} min={1} max={30} step={1} onChange={(outlineWidth) => onPatch({ outlineWidth }, "outlineWidth")} />
          <Colour label={L("outlineColor")} value={layer.outlineColor} onChange={(outlineColor) => onPatch({ outlineColor }, "outlineColor")} />
        </>
      )}
      {common}
    </div>
  );
}
