import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Gift, Palette, RefreshCw } from "lucide-react";

import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { GiftDesignFace, type GiftCardTexts } from "@/components/store/GiftCardFace";
import { loadGiftCardDesigns } from "@/lib/gift-cards/gift-cards.functions";
import { GIFT_BACK_LAYERS, type GiftDesignPublic } from "@/lib/gift-cards/model";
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
  const [picking, setPicking] = useState(false);
  // undefined = follow the store's default design; null = the standard orange
  // card, chosen by the customer; otherwise a design from the library.
  // Kept apart from the amount, so choosing one never resets the other.
  const [chosen, setChosen] = useState<string | null | undefined>(undefined);
  const [broken, setBroken] = useState<string[]>([]);
  const [backBroken, setBackBroken] = useState(false);

  const loadDesigns = useServerFn(loadGiftCardDesigns);
  const { data: catalog } = useQuery({
    queryKey: ["gift-card-designs"],
    queryFn: () => loadDesigns(),
    staleTime: 60 * 60_000,
    retry: false,
  });
  const designs = (catalog?.designs ?? []).filter((d) => !broken.includes(d.id));
  const wanted = chosen === undefined ? (catalog?.defaultId ?? null) : chosen;
  // The standard orange card is the fallback whenever no library design can be shown.
  const design = designs.find((d) => d.id === wanted) ?? null;
  const categories = [...new Set(designs.map((d) => d.category))];
  // The one common reverse side, when the administrator has published it;
  // otherwise every card keeps the reverse side it had before.
  const back = backBroken ? null : (catalog?.back ?? null);

  // Standard card texts follow the site language. The greeting is the
  // translated placeholder; a buyer's own greeting (a later stage) will be
  // passed here as it was written and never translated.
  const texts: GiftCardTexts = {
    brand: "JOY",
    title: t("gift_card_title"),
    amount: `${amount} ${t("studio_credits_word")}`,
    description: t("gift_card_back_desc"),
    greeting: t("gift_card_back_title"),
  };
  const face = (side: "front" | "back", shown: GiftDesignPublic | null): ReactNode =>
    side === "back" && back ? (
      <GiftDesignFace
        side="back"
        url={back.url}
        layout={back.layout}
        layers={GIFT_BACK_LAYERS}
        texts={{ ...texts, title: t("gift_card_name") }}
        onBroken={() => setBackBroken(true)}
      />
    ) : shown ? (
      <GiftDesignFace
        side={side}
        url={shown.url}
        layout={shown.layout}
        texts={texts}
        onBroken={() => setBroken((ids) => (ids.includes(shown.id) ? ids : [...ids, shown.id]))}
      />
    ) : side === "front" ? (
      <CardFront amount={amount} />
    ) : (
      <CardBack amount={amount} />
    );
  const option = (shown: GiftDesignPublic | null, name: string) => {
    const active = (shown?.id ?? null) === (design?.id ?? null);
    return (
      <button
        key={shown?.id ?? "standard"}
        type="button"
        role="radio"
        aria-checked={active}
        onClick={() => setChosen(shown?.id ?? null)}
        className="min-w-0 text-left"
      >
        <span
          className={`relative block aspect-[8/5] w-full rounded-2xl text-[4px] ring-offset-2 ring-offset-background ${
            active ? "ring-2 ring-primary" : "ring-1 ring-border"
          }`}
        >
          {face("front", shown)}
        </span>
        <span className="mt-1 block truncate text-xs text-muted-foreground">{name}</span>
      </button>
    );
  };

  const upcoming = ["gift_card_add_greeting", "gift_card_checkout"];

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
            {face("front", design)}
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
                {face("front", design)}
              </span>
              <span
                className="absolute inset-0 block text-left"
                style={{ backfaceVisibility: "hidden", transform: "rotateY(180deg)" }}
              >
                {face("back", design)}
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
            <button
              type="button"
              aria-expanded={picking}
              onClick={() => setPicking((v) => !v)}
              className={`inline-flex items-center justify-center gap-2 rounded-2xl border px-3 py-2 text-sm font-medium transition-colors ${
                picking ? "border-primary bg-primary/[0.06] text-foreground" : "border-border bg-background text-foreground hover:border-primary/60"
              }`}
            >
              <Palette className="h-4 w-4 text-primary" />
              {t("gift_card_change_design")}
            </button>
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
          {picking && (
            <div role="radiogroup" aria-label={t("gift_card_design_choose")} className="rounded-2xl border border-border bg-background p-3">
              <div className="text-sm font-medium">{t("gift_card_design_choose")}</div>
              <p className="mt-0.5 text-xs text-muted-foreground">{t("gift_card_design_free")}</p>
              <div className="mt-3 grid grid-cols-3 gap-3">{option(null, t("gift_card_design_standard"))}</div>
              {categories.map((category) => (
                <div key={category} className="mt-3">
                  {category && <div className="text-xs font-medium text-foreground">{category}</div>}
                  <div className="mt-2 grid grid-cols-3 gap-3">
                    {designs.filter((d) => d.category === category).map((d) => option(d, d.name))}
                  </div>
                </div>
              ))}
            </div>
          )}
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
