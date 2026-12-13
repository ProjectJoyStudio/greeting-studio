// The recipient's view of a prepared gift: the frozen card with its flip, and
// nothing to edit. It draws with the same faces and the same greeting fit as
// the owner's window, so both see the same card.
import { useState, type ReactNode } from "react";
import { RefreshCw } from "lucide-react";

import { GiftDesignFace, type GiftCardTexts } from "@/components/store/GiftCardFace";
import { BACK_SIDE_LAYERS, CardBack, CardFront, STANDARD_GREETING } from "@/components/store/GiftCardProduct";
import { useGreetingFit } from "@/components/store/gift-greeting-fit";
import { GIFT_BACK_LAYERS, fittedGiftSize, giftGreetingArea, type SharedGift } from "@/lib/gift-cards/model";
import { useI18n } from "@/lib/i18n";

export function GiftCardShared({ gift }: { gift: SharedGift }) {
  const { t } = useI18n();
  const [flipped, setFlipped] = useState(false);
  const cardArea = gift.back
    ? giftGreetingArea(gift.back.layout, GIFT_BACK_LAYERS)
    : gift.front ? giftGreetingArea(gift.front.layout, BACK_SIDE_LAYERS) : STANDARD_GREETING;
  const font = gift.greeting.font;
  const area = font ? { ...cardArea, font } : cardArea;
  // The sender's words exactly as written — never translated. They were
  // measured to fit when the gift was saved; the same measuring sizes them here.
  const own = gift.greeting.text;
  const fit = useGreetingFit(own, area);
  const size = !own ? undefined : typeof fit === "number" ? fit : fit === null ? fittedGiftSize(area, own) : undefined;
  const texts: GiftCardTexts = {
    brand: "JOY",
    title: t("gift_card_title"),
    amount: `${gift.amount} ${t("studio_credits_word")}`,
    description: t("gift_card_back_desc"),
    greeting: own ? (size ? own : "") : t("gift_card_greeting_default"),
  };
  const fitted = { ...(size ? { greetingSize: size } : {}), ...(own && font ? { greetingFont: font } : {}) };
  const face = (side: "front" | "back"): ReactNode =>
    side === "back" && gift.back ? (
      <GiftDesignFace side="back" url={gift.back.url} layout={gift.back.layout} layers={GIFT_BACK_LAYERS} texts={{ ...texts, title: t("gift_card_name") }} {...fitted} />
    ) : gift.front ? (
      <GiftDesignFace side={side} url={gift.front.url} layout={gift.front.layout} texts={texts} {...fitted} />
    ) : side === "front" ? (
      <CardFront amount={gift.amount} />
    ) : (
      <CardBack amount={gift.amount} greeting={texts.greeting} greetingSize={size} greetingFont={own ? font : null} />
    );

  return (
    <div className="grid gap-4">
      <button
        type="button"
        onClick={() => setFlipped((v) => !v)}
        aria-label={t("gift_card_flip")}
        aria-pressed={flipped}
        className="relative mx-auto aspect-[8/5] w-full max-w-xl rounded-2xl text-[11px] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring sm:text-[17px]"
        style={{ perspective: "1200px" }}
      >
        <span
          className="absolute inset-0 block transition-transform duration-500 motion-reduce:transition-none"
          style={{ transformStyle: "preserve-3d", transform: flipped ? "rotateY(180deg)" : "rotateY(0deg)" }}
        >
          <span className="absolute inset-0 block text-left" style={{ backfaceVisibility: "hidden" }}>{face("front")}</span>
          <span className="absolute inset-0 block text-left" style={{ backfaceVisibility: "hidden", transform: "rotateY(180deg)" }}>
            {face("back")}
          </span>
        </span>
      </button>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="font-display text-lg font-semibold text-foreground">{gift.amount} {t("studio_credits_word")}</span>
        <button
          type="button"
          onClick={() => setFlipped((v) => !v)}
          className="inline-flex min-h-11 items-center gap-2 rounded-full border border-border bg-background px-4 py-2 text-sm font-medium hover:border-primary/60"
        >
          <RefreshCw className="h-4 w-4" />
          {t("gift_card_flip")}
        </button>
      </div>
    </div>
  );
}
