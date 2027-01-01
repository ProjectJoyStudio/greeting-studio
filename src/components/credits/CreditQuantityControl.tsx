import { Minus, Plus } from "lucide-react";

import { Slider } from "@/components/ui/slider";
import { useI18n } from "@/lib/i18n";
import {
  CREDIT_PURCHASE_MAX,
  CREDIT_PURCHASE_MIN,
  CREDIT_PURCHASE_STEP,
  clampCreditQuantity,
} from "@/lib/credits/purchase-rules";

/** The −1 / slider / +1 quantity control shared by every credit purchase. */
export function CreditQuantityControl({
  credits,
  onChange,
}: {
  credits: number;
  onChange: (credits: number) => void;
}) {
  const { t } = useI18n();
  const stepButton =
    "credit-buy-button flex size-11 shrink-0 items-center justify-center rounded-full disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        aria-label={t("credits_decrease_quantity")}
        disabled={credits <= CREDIT_PURCHASE_MIN}
        onClick={() => onChange(clampCreditQuantity(credits - CREDIT_PURCHASE_STEP))}
        className={stepButton}
      >
        <Minus className="size-5" aria-hidden />
      </button>
      <Slider
        className="credit-quantity-slider min-w-0 flex-1 py-3"
        value={[credits]}
        min={CREDIT_PURCHASE_MIN}
        max={CREDIT_PURCHASE_MAX}
        step={CREDIT_PURCHASE_STEP}
        onValueChange={(values) => onChange(clampCreditQuantity(values[0] ?? CREDIT_PURCHASE_MIN))}
        aria-label={t("credits_custom_quantity")}
      />
      <button
        type="button"
        aria-label={t("credits_increase_quantity")}
        disabled={credits >= CREDIT_PURCHASE_MAX}
        onClick={() => onChange(clampCreditQuantity(credits + CREDIT_PURCHASE_STEP))}
        className={stepButton}
      >
        <Plus className="size-5" aria-hidden />
      </button>
    </div>
  );
}
