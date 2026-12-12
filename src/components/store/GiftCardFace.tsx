// One side of a gift card drawn from the design library: the background
// picture (which never holds text) with the card's text areas laid over it as
// separate layers. Used by the store and by the admin preview, so both show
// exactly the same card. Text scales with the card's own width.
import type { CSSProperties, PointerEvent } from "react";
import {
  GIFT_LAYERS, GIFT_LAYER_SIDE, GIFT_LINE_HEIGHT, fittedGiftSize, giftFontFamily, isLightColor, isSiteGiftFont,
  type GiftDragMode, type GiftLayer, type GiftLayerId, type GiftLayout,
} from "@/lib/gift-cards/model";

/**
 * The text of each layer. brand, title, amount and description are standard
 * translated texts; greeting is the translated placeholder until a later
 * stage puts the buyer's own words there — those are never translated.
 */
export type GiftCardTexts = Record<GiftLayerId, string>;

/** Admin editor only: layers can be grabbed on the preview; the editor owns the dragging. */
export interface GiftFaceEdit {
  active: GiftLayerId;
  onGrab: (id: GiftLayerId, mode: GiftDragMode, event: PointerEvent<HTMLElement>) => void;
}

const WEIGHT: Record<GiftLayerId, number> = { brand: 600, title: 600, amount: 600, description: 400, greeting: 500 };
const PLATE = { none: undefined, light: "rgba(255, 255, 255, 0.82)", dark: "rgba(24, 16, 8, 0.58)" } as const;
const JUSTIFY = { left: "flex-start", center: "center", right: "flex-end" } as const;
const HANDLE = "absolute block h-4 w-4 rounded-sm border border-background bg-primary";

/** How a layer's text is drawn, apart from its letter size. Shared with the greeting fit check, which must measure exactly this. */
export function giftTextStyle(id: GiftLayerId, layer: GiftLayer): CSSProperties {
  const plate = PLATE[layer.plate];
  const site = isSiteGiftFont(layer.font);
  return {
    lineHeight: GIFT_LINE_HEIGHT,
    color: layer.color,
    fontFamily: giftFontFamily(layer.font),
    // Library fonts are drawn as designed: no faked bold or slant on handwriting.
    fontWeight: site ? WEIGHT[id] : 400,
    overflowWrap: "anywhere",
    ...(id === "brand" ? { letterSpacing: "0.3em" } : {}),
    ...(id === "greeting" ? { whiteSpace: "pre-line", ...(site ? { fontStyle: "italic" } : {}) } : {}),
    ...(plate
      ? { background: plate, borderRadius: "0.5em", padding: "0.3em 0.6em" }
      : { textShadow: isLightColor(layer.color) ? "0 1px 0.25em rgba(0, 0, 0, 0.45)" : "0 1px 0.25em rgba(255, 255, 255, 0.6)" }),
  };
}

export function GiftDesignFace({ side, url, layout, texts, layers, onBroken, highlight, edit, greetingSize, greetingFont }: {
  side: "front" | "back";
  url: string;
  layout: GiftLayout;
  texts: GiftCardTexts;
  /** Which text areas this face shows; by default the ones that belong to its side. */
  layers?: readonly GiftLayerId[];
  /** The picture could not be shown; the caller falls back to the standard card. */
  onBroken?: () => void;
  /** Admin editor only: outlines the layer being edited. */
  highlight?: GiftLayerId | null;
  edit?: GiftFaceEdit;
  /** The buyer's own greeting: the letter size (cqw) found by measuring the real text. */
  greetingSize?: number;
  /** The buyer's own greeting: the font the buyer chose for it. Standard texts never take it. */
  greetingFont?: string;
}) {
  const shown = layers ?? GIFT_LAYERS.filter((id) => GIFT_LAYER_SIDE[id] === side);
  return (
    <span data-gift-face className="absolute inset-0 block overflow-hidden rounded-2xl bg-muted shadow-warm" style={{ containerType: "inline-size" }}>
      <img src={url} alt="" draggable={false} onError={onBroken} className="absolute inset-0 h-full w-full object-cover" />
      {shown.map((id) => {
        const layer = id === "greeting" && greetingFont ? { ...layout[id], font: greetingFont } : layout[id];
        const text = texts[id];
        const active = edit?.active === id;
        const grab = (mode: GiftDragMode) => (event: PointerEvent<HTMLElement>) => edit?.onGrab(id, mode, event);
        return (
          <span
            key={id}
            className="absolute block"
            onPointerDown={edit ? grab("move") : undefined}
            style={{
              left: `${layer.x}%`, top: `${layer.y}%`, width: `${layer.w}%`, textAlign: layer.align,
              // A fixed area: the text sits in its middle and is sized to fit it whole.
              ...(layer.h > 0 ? { height: `${layer.h}%`, display: "flex", alignItems: "center", justifyContent: JUSTIFY[layer.align] } : {}),
              ...(highlight === id || active || (edit && layer.h > 0) ? { outline: "1px dashed currentColor", outlineOffset: "2px", color: layer.color } : {}),
              ...(edit ? { cursor: "move", touchAction: "none", userSelect: "none" } : {}),
            }}
          >
            <span
              className="inline-block max-w-full"
              style={{ fontSize: `${id === "greeting" && greetingSize ? greetingSize : fittedGiftSize(layer, text)}cqw`, ...giftTextStyle(id, layer) }}
            >
              {text}
            </span>
            {active && (
              <>
                <span aria-hidden className={`${HANDLE} right-0 top-1/2 -translate-y-1/2 cursor-ew-resize`} onPointerDown={grab("width")} />
                <span aria-hidden className={`${HANDLE} bottom-0 right-0 translate-y-1/2 cursor-nwse-resize rounded-full`} onPointerDown={grab("size")} />
                {layer.h > 0 && <span aria-hidden className={`${HANDLE} bottom-0 left-1/2 -translate-x-1/2 translate-y-1/2 cursor-ns-resize`} onPointerDown={grab("height")} />}
              </>
            )}
          </span>
        );
      })}
    </span>
  );
}
