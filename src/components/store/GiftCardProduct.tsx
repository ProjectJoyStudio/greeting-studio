import { useState } from "react";
import { Gift, RefreshCw } from "lucide-react";

import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { useI18n } from "@/lib/i18n";

// Display options only: no prices, purchases, codes or sending exist yet.
// Later stages replace these with server-provided gift offers.
const GIFT_AMOUNTS = [10, 20, 50, 100] as const;
type GiftAmount = (typeof GIFT_AMOUNTS)[number];

const FACE = "absolute inset-0 flex flex-col justify-between overflow-hidden rounded-2xl p-[7%]";

function CardFront({ amount }: { amount: GiftAmount }) {
  const { t } = useI18n();
  return (
    <div className={`${FACE} bg-gold-gradient text-primary-foreground shadow-warm`}>
      <span
        aria-hidden
        className="absolute -right-[12%] -top-[30%] aspect-square w-[60%] rounded-full bg-background/15"
      />
      <span
        aria-hidden
        className="absolute -bottom-[45%] -left-[10%] aspect-square w-[70%] rounded-full bg-background/10"
      />
      <div className="relative flex items-center justify-between">
        <span className="font-display text-[1.1em] font-semibold tracking-[0.3em]">JOY</span>
        <Gift className="h-[1.4em] w-[1.4em]" />
      </div>
      <div className="relative">
        <div className="font-display text-[1.5em] font-semibold leading-tight">
          {t("gift_card_title")}
        </div>
        <div className="mt-[0.3em] flex items-baseline gap-[0.4em]">
          <span className="font-display text-[2.6em] font-semibold leading-none">{amount}</span>
          <span className="text-[0.85em] opacity-90">{t("studio_credits_word")}</span>
        </div>
      </div>
    </div>
  );
}

function CardBack({ amount }: { amount: GiftAmount }) {
  const { t } = useI18n();
  return (
    <div className={`${FACE} border border-primary/40 bg-card text-foreground shadow-warm`}>
      <div className="flex items-center justify-between text-primary">
        <span className="font-display text-[1.1em] font-semibold tracking-[0.3em]">JOY</span>
        <span className="font-display text-[1.1em] font-semibold">
          {amount} {t("studio_credits_word")}
        </span>
      </div>
      <p className="rounded-xl border border-dashed border-primary/40 px-[5%] py-[6%] text-center font-display text-[1.15em] italic text-muted-foreground">
        {t("gift_card_back_title")}
      </p>
      <p className="text-[0.8em] leading-snug text-muted-foreground">{t("gift_card_back_desc")}</p>
    </div>
  );
}

function AmountSelector({
  amount,
  onChange,
}: {
  amount: GiftAmount;
  onChange: (next: GiftAmount) => void;
}) {
  const { t } = useI18n();
  return (
    <div role="radiogroup" aria-label={t("gift_card_amount")} className="flex flex-wrap gap-2">
      {GIFT_AMOUNTS.map((value) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={value === amount}
          onClick={() => onChange(value)}
          className={`min-w-12 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors ${
            value === amount
              ? "border-primary bg-primary text-primary-foreground"
              : "border-border bg-background text-foreground hover:border-primary/60"
          }`}
        >
          {value}
        </button>
      ))}
    </div>
  );
}

export function GiftCardProduct() {
  const { t } = useI18n();
  const [amount, setAmount] = useState<GiftAmount>(20);
  const [open, setOpen] = useState(false);
  const [flipped, setFlipped] = useState(false);

  const upcoming = ["gift_card_add_greeting", "gift_card_change_design", "gift_card_checkout"];

  return (
    <>
      <article className="relative flex flex-col rounded-3xl border border-border bg-card/70 p-6">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
          <div className="min-w-0">
            <h2 className="font-display text-xl font-semibold tracking-tight">
              {t("gift_card_name")}
            </h2>
            <div className="mt-1 inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <Gift className="h-3 w-3 text-primary" />
              {amount} {t("studio_credits_word")}
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setFlipped(false);
              setOpen(true);
            }}
            aria-label={t("gift_card_open")}
            className="relative aspect-[8/5] w-32 shrink-0 rounded-2xl text-[7px] transition-transform hover:scale-[1.03] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:w-36 sm:text-[8px]"
          >
            <CardFront amount={amount} />
          </button>
        </div>
        <p className="mt-3 text-sm text-muted-foreground">{t("gift_card_desc")}</p>
        <div className="mt-4">
          <AmountSelector amount={amount} onChange={setAmount} />
        </div>
        <button
          type="button"
          onClick={() => {
            setFlipped(false);
            setOpen(true);
          }}
          className="mt-6 inline-flex items-center justify-center gap-2 rounded-full border border-primary/50 bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-primary/[0.06]"
        >
          {t("gift_card_open")}
        </button>
      </article>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92vh] max-w-lg overflow-y-auto">
          <DialogTitle className="font-display text-2xl">{t("gift_card_name")}</DialogTitle>
          <DialogDescription>{t("gift_card_desc")}</DialogDescription>

          <button
            type="button"
            onClick={() => setFlipped((v) => !v)}
            aria-label={t("gift_card_flip")}
            aria-pressed={flipped}
            className="relative mx-auto aspect-[8/5] w-full max-w-md rounded-2xl text-[11px] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring sm:text-[15px]"
            style={{ perspective: "1200px" }}
          >
            <span
              className="absolute inset-0 block transition-transform duration-500 motion-reduce:transition-none"
              style={{
                transformStyle: "preserve-3d",
                transform: flipped ? "rotateY(180deg)" : "rotateY(0deg)",
              }}
            >
              <span className="absolute inset-0 block text-left" style={{ backfaceVisibility: "hidden" }}>
                <CardFront amount={amount} />
              </span>
              <span
                className="absolute inset-0 block text-left"
                style={{ backfaceVisibility: "hidden", transform: "rotateY(180deg)" }}
              >
                <CardBack amount={amount} />
              </span>
            </span>
          </button>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <AmountSelector amount={amount} onChange={setAmount} />
            <button
              type="button"
              onClick={() => setFlipped((v) => !v)}
              className="inline-flex items-center gap-2 rounded-full border border-border bg-background px-3 py-1.5 text-sm font-medium hover:border-primary/60"
            >
              <RefreshCw className="h-4 w-4" />
              {t("gift_card_flip")}
            </button>
          </div>

          <div className="grid gap-2 sm:grid-cols-3">
            {upcoming.map((key) => (
              <button
                key={key}
                type="button"
                disabled
                className="inline-flex cursor-not-allowed flex-col items-center justify-center gap-0.5 rounded-2xl border border-border bg-muted/40 px-3 py-2 text-sm font-medium text-muted-foreground"
              >
                {t(key)}
                <span className="text-[10px] font-semibold uppercase tracking-widest">
                  {t("soon")}
                </span>
              </button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">{t("gift_card_soon_note")}</p>

          <DialogClose asChild>
            <button
              type="button"
              className="inline-flex items-center justify-center rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
            >
              {t("gift_card_close")}
            </button>
          </DialogClose>
        </DialogContent>
      </Dialog>
    </>
  );
}
