import { useState } from "react";
import { Coins } from "lucide-react";

import { GiftCardProduct } from "@/components/store/GiftCardProduct";
import { Slider } from "@/components/ui/slider";
import { useI18n } from "@/lib/i18n";
import type { Lang } from "@/lib/i18n/types";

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
      className="inline-flex min-h-11 w-full cursor-not-allowed items-center justify-center rounded-full border border-gold/60 bg-gold/15 px-5 py-2.5 text-sm font-semibold text-foreground opacity-65 shadow-sm"
    >
      {t("credits_buy")}
    </button>
  );
}

function FixedCreditCard({ credits }: { credits: number }) {
  const { t, lang } = useI18n();
  const selection = { credits, priceEUR: priceFor(credits) };

  return (
    <article className="relative flex h-full min-w-0 flex-col overflow-hidden rounded-3xl border border-gold/45 bg-card/80 p-6 shadow-warm">
      <div aria-hidden className="absolute inset-x-6 top-0 h-px bg-gold-gradient" />
      <div className="flex items-start justify-between gap-4">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-gold/50 bg-gold/10">
          <Coins className="h-5 w-5 text-primary" aria-hidden />
        </span>
        <span className="shrink-0 font-display text-3xl font-semibold tracking-tight text-primary">
          {formatPrice(selection.priceEUR, lang)}
        </span>
      </div>
      <h2 className="mt-8 font-display text-3xl font-semibold tracking-tight">
        {new Intl.NumberFormat(lang).format(credits)}{" "}
        <span className="text-lg font-normal text-muted-foreground">{t("studio_credits_word")}</span>
      </h2>
      <p className="mt-2 text-sm text-muted-foreground">{t("credits_rate")}</p>
      <div className="mt-auto pt-8">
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
    <section className="relative mt-6 overflow-hidden rounded-3xl border border-gold/45 bg-card/80 p-6 shadow-warm sm:p-8" aria-labelledby="custom-credit-title">
      <div aria-hidden className="absolute inset-x-8 top-0 h-px bg-gold-gradient" />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 id="custom-credit-title" className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
            {t("credits_custom_title")}
          </h2>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">{t("credits_custom_sub")}</p>
        </div>
        <span className="inline-flex shrink-0 items-center self-start rounded-full border border-gold/40 bg-gold/10 px-3 py-1.5 text-xs font-medium text-primary">
          {t("credits_rate")}
        </span>
      </div>

      <div className="mt-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <span className="text-sm font-medium text-foreground">{t("credits_custom_quantity")}</span>
          <output className="font-display text-2xl font-semibold text-primary">
            {number.format(credits)} <span className="text-base font-normal text-muted-foreground">{t("studio_credits_word")}</span>
          </output>
        </div>
        <Slider
          className="mt-4 py-2"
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
        <div className="mt-1 flex justify-between text-xs text-muted-foreground">
          <span>{number.format(CUSTOM_CREDIT_MIN)}</span>
          <span>{number.format(CUSTOM_CREDIT_MAX)}</span>
        </div>
      </div>

      <div className="mt-8 flex flex-col gap-5 border-t border-gold/25 pt-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <span className="text-sm text-muted-foreground">{t("credits_total")}</span>
          <p className="mt-1 font-display text-3xl font-semibold tracking-tight text-primary">
            {formatPrice(selection.priceEUR, lang)}
          </p>
        </div>
        <div className="sm:w-56">
          <BuyCreditsButton selection={selection} />
        </div>
      </div>
    </section>
  );
}

export function CreditPurchaseShowcase() {
  return (
    <>
      <div className="mt-10 grid items-stretch gap-6 lg:grid-cols-2">
        <div className="min-w-0">
          <GiftCardProduct />
        </div>
        <FixedCreditCard credits={FIXED_CREDIT_OPTIONS[0]} />
      </div>
      <div className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
        {FIXED_CREDIT_OPTIONS.slice(1).map((credits) => (
          <FixedCreditCard key={credits} credits={credits} />
        ))}
      </div>
      <CustomCreditPurchase />
    </>
  );
}
