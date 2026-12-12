// One side of a gift card drawn from the design library: the background
// picture (which never holds text) with the card's text areas laid over it as
// separate layers. Used by the store and by the admin preview, so both show
// exactly the same card. Text scales with the card's own width.
import {
  GIFT_LAYERS, GIFT_LAYER_SIDE, GIFT_LINE_HEIGHT, fittedGiftSize, isLightColor,
  type GiftLayerId, type GiftLayout,
} from "@/lib/gift-cards/model";

/**
 * The text of each layer. brand, title, amount and description are standard
 * translated texts; greeting is the translated placeholder until a later
 * stage puts the buyer's own words there — those are never translated.
 */
export type GiftCardTexts = Record<GiftLayerId, string>;

const WEIGHT: Record<GiftLayerId, number> = { brand: 600, title: 600, amount: 600, description: 400, greeting: 500 };
const PLATE = { none: undefined, light: "rgba(255, 255, 255, 0.82)", dark: "rgba(24, 16, 8, 0.58)" } as const;

export function GiftDesignFace({ side, url, layout, texts, onBroken, highlight }: {
  side: "front" | "back";
  url: string;
  layout: GiftLayout;
  texts: GiftCardTexts;
  /** The picture could not be shown; the caller falls back to the standard card. */
  onBroken?: () => void;
  /** Admin editor only: outlines the layer being edited. */
  highlight?: GiftLayerId | null;
}) {
  return (
    <span className="absolute inset-0 block overflow-hidden rounded-2xl bg-muted shadow-warm" style={{ containerType: "inline-size" }}>
      <img src={url} alt="" draggable={false} onError={onBroken} className="absolute inset-0 h-full w-full object-cover" />
      {GIFT_LAYERS.filter((id) => GIFT_LAYER_SIDE[id] === side).map((id) => {
        const layer = layout[id];
        const text = texts[id];
        const plate = PLATE[layer.plate];
        return (
          <span
            key={id}
            className="absolute block"
            style={{
              left: `${layer.x}%`, top: `${layer.y}%`, width: `${layer.w}%`, textAlign: layer.align,
              ...(highlight === id ? { outline: "1px dashed currentColor", outlineOffset: "2px" } : {}),
            }}
          >
            <span
              className="inline-block max-w-full"
              style={{
                fontSize: `${fittedGiftSize(layer, text)}cqw`,
                lineHeight: GIFT_LINE_HEIGHT,
                color: layer.color,
                fontFamily: layer.font === "display" ? "var(--font-display)" : "var(--font-sans)",
                fontWeight: WEIGHT[id],
                overflowWrap: "anywhere",
                ...(id === "brand" ? { letterSpacing: "0.3em" } : {}),
                ...(id === "greeting" ? { fontStyle: "italic", whiteSpace: "pre-line" } : {}),
                ...(plate
                  ? { background: plate, borderRadius: "0.5em", padding: "0.3em 0.6em" }
                  : { textShadow: isLightColor(layer.color) ? "0 1px 0.25em rgba(0, 0, 0, 0.45)" : "0 1px 0.25em rgba(255, 255, 255, 0.6)" }),
              }}
            >
              {text}
            </span>
          </span>
        );
      })}
    </span>
  );
}
