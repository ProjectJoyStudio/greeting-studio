import { useState } from "react";
import { Minus, Plus, ShoppingCart } from "lucide-react";

import { GiftCardProduct } from "@/components/store/GiftCardProduct";
import { Slider } from "@/components/ui/slider";
import { useI18n } from "@/lib/i18n";
import type { Lang } from "@/lib/i18n/types";
import joyLogo from "@/assets/project-joy-logo.png.asset.json";

const CREDIT_PRICE_EUR = 0.5;
const FIXED_CREDIT_OPTIONS = [10, 20, 50, 100, 500] as const;
const CUSTOM_CREDIT_MIN = 10;
const CUSTOM_CREDIT_MAX = 1000;
const CUSTOM_CREDIT_STEP = 1;

export interface CreditPurchaseSelection {
  credits: number;
  priceEUR: number;
}

const priceFor = (credits: number) => credits * CREDIT_PRICE_EUR;

function formatPrice(value: number, lang: Lang) {
  return new Intl.NumberFormat(lang, {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(value);
}

/** One future payment boundary for every fixed and custom credit selection. */
function BuyCreditsButton({ selection }: { selection: CreditPurchaseSelection }) {
  const { t } = useI18n();

  return (
    <button
      type="button"
      disabled
      data-credits={selection.credits}
      data-price-eur={selection.priceEUR.toFixed(2)}
      aria-label={`${t("credits_buy")}: ${selection.credits} ${t("studio_credits_word")}`}
      title={t("credits_payment_unavailable")}
      className="credit-buy-button inline-flex min-h-11 w-full cursor-not-allowed items-center justify-center gap-2 rounded-full px-3 py-2 text-sm font-semibold sm:text-base"
    >
      <ShoppingCart className="size-5 shrink-0" aria-hidden />
      {t("credits_buy")}
    </button>
  );
}

function FixedCreditCard({ credits, featured = false }: { credits: number; featured?: boolean }) {
  const { t, lang } = useI18n();
  const selection = { credits, priceEUR: priceFor(credits) };

  return (
    <article className={`credit-option relative flex min-w-0 flex-col rounded-[22px] p-4 ${featured ? "credit-option-featured" : ""}`}>
      <div className={`grid min-w-0 items-center ${featured ? "grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] gap-3" : "grid-cols-[minmax(0,0.65fr)_minmax(0,1fr)] gap-2"}`}>
        <img src={joyLogo.url} alt="" width={691} height={690} loading="lazy" className="credit-option-logo w-full object-contain" />
        <div className="min-w-0 text-center">
          <h2 className={`font-display font-semibold leading-none tracking-tight ${featured ? "text-5xl sm:text-6xl" : "text-3xl sm:text-4xl"}`}>
            {new Intl.NumberFormat(lang).format(credits)}
            <span className={`mt-1 block font-display font-semibold ${featured ? "text-xl sm:text-2xl" : "text-base"}`}>{t("studio_credits_word")}</span>
          </h2>
          <p className={`credit-price mx-auto mt-2 w-fit min-w-24 rounded-full px-5 font-display font-semibold leading-tight ${featured ? "text-4xl sm:text-5xl" : "text-2xl"}`}>
            {formatPrice(selection.priceEUR, lang)}
          </p>
        </div>
      </div>
      <div className="relative mt-3">
        <BuyCreditsButton selection={selection} />
      </div>
    </article>
  );
}

function CustomCreditPurchase() {
  const { t, lang } = useI18n();
  const [credits, setCredits] = useState(CUSTOM_CREDIT_MIN);
  const selection = { credits, priceEUR: priceFor(credits) };
  const number = new Intl.NumberFormat(lang);

  return (
    <section className="credit-option mt-4 grid min-w-0 gap-6 rounded-[24px] p-5 sm:p-6 lg:grid-cols-[minmax(0,2.4fr)_minmax(0,1fr)]" aria-labelledby="custom-credit-title">
      <div className="min-w-0">
        <h2 id="custom-credit-title" className="text-center font-display text-2xl font-semibold tracking-tight sm:text-3xl">
          {t("credits_custom_title")}
        </h2>
        <p className="mt-2 text-center text-xs text-credit-muted">{t("credits_custom_sub")}</p>
        <div className="mt-7 px-2">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label={t("credits_decrease_quantity")}
              disabled={credits <= CUSTOM_CREDIT_MIN}
              onClick={() => setCredits((current) => Math.max(CUSTOM_CREDIT_MIN, current - CUSTOM_CREDIT_STEP))}
              className="credit-buy-button flex size-11 shrink-0 items-center justify-center rounded-full disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              <Minus className="size-5" aria-hidden />
            </button>
          <Slider
            className="credit-quantity-slider min-w-0 flex-1 py-3"
            value={[credits]}
            min={CUSTOM_CREDIT_MIN}
            max={CUSTOM_CREDIT_MAX}
            step={CUSTOM_CREDIT_STEP}
            onValueChange={(values) => {
              const next = Math.round(values[0] ?? CUSTOM_CREDIT_MIN);
              setCredits(Math.min(CUSTOM_CREDIT_MAX, Math.max(CUSTOM_CREDIT_MIN, next)));
            }}
            aria-label={t("credits_custom_quantity")}
          />
            <button
              type="button"
              aria-label={t("credits_increase_quantity")}
              disabled={credits >= CUSTOM_CREDIT_MAX}
              onClick={() => setCredits((current) => Math.min(CUSTOM_CREDIT_MAX, current + CUSTOM_CREDIT_STEP))}
              className="credit-buy-button flex size-11 shrink-0 items-center justify-center rounded-full disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              <Plus className="size-5" aria-hidden />
            </button>
          </div>
          <div className="mx-14 mt-1 flex justify-between text-sm text-credit-muted">
            <span>{number.format(CUSTOM_CREDIT_MIN)}</span>
            <span>{number.format(CUSTOM_CREDIT_MAX)}</span>
          </div>
        </div>
      </div>
      <div className="flex min-w-0 flex-col items-center justify-center border-t border-credit-border pt-5 lg:border-l lg:border-t-0 lg:pl-5 lg:pt-0">
        <output aria-label={t("credits_custom_quantity")} className="text-center font-display text-3xl font-semibold leading-tight">
          {number.format(credits)} <span className="text-xl">{t("studio_credits_word")}</span>
        </output>
        <p className="credit-price mt-2 rounded-full px-6 font-display text-3xl font-semibold" aria-label={t("credits_total")}>
          {formatPrice(selection.priceEUR, lang)}
        </p>
        <div className="mt-3 w-full">
          <BuyCreditsButton selection={selection} />
        </div>
      </div>
    </section>
  );
}

export function CreditPurchaseShowcase() {
  return (
    <>
      <div className="mt-6 grid items-start gap-4 lg:grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)]">
        <div className="min-w-0">
          <GiftCardProduct />
        </div>
        <FixedCreditCard credits={FIXED_CREDIT_OPTIONS[0]} featured />
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {FIXED_CREDIT_OPTIONS.slice(1).map((credits) => (
          <FixedCreditCard key={credits} credits={credits} />
        ))}
      </div>
      <CustomCreditPurchase />
    </>
  );
}
