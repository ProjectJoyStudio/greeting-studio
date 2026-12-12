import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Gift, MessageSquareHeart, Palette, RefreshCw, Trash2 } from "lucide-react";

import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { GiftDesignFace, giftTextStyle, type GiftCardTexts } from "@/components/store/GiftCardFace";
import { GiftGreetingEditor } from "@/components/store/GiftGreetingEditor";
import {
  GIFT_AMOUNTS, GIFT_AMOUNT_DEFAULT, clearGiftDraft, isEmptyGiftDraft, loadGiftDraft, saveGiftDraft,
  type GiftAmount, type GiftCardDraft, type GiftGreetingMode,
} from "@/components/store/gift-card-draft";
import { useGreetingFit } from "@/components/store/gift-greeting-fit";
import { loadGiftCardDesigns } from "@/lib/gift-cards/gift-cards.functions";
import {
  GIFT_BACK_LAYERS, GIFT_LAYERS, GIFT_LAYER_SIDE, fittedGiftSize, giftGreetingArea, type GiftDesignPublic, type GiftLayer,
} from "@/lib/gift-cards/model";
import { useI18n } from "@/lib/i18n";

// The amounts (gift-card-draft.ts) are display options only: no prices,
// purchases, codes or sending exist yet. Later stages replace them with
// server-provided gift offers.

/** The greeting area of the standard orange card's reverse side (no library picture). Colour comes from the site theme. */
const STANDARD_GREETING: GiftLayer = { x: 10, y: 24, w: 80, h: 40, size: 5, font: "display", color: "#000000", align: "center", plate: "none" };
const BACK_SIDE_LAYERS = GIFT_LAYERS.filter((id) => GIFT_LAYER_SIDE[id] === "back");

/** A personal greeting as the card draws it: measured to fit `areaKey`'s area with this font and size. */
interface ShownGreeting { text: string; size: number; font: string | null; areaKey: string }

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

function CardBack({ amount, greeting, greetingSize, greetingFont }: { amount: GiftAmount; greeting: string; greetingSize: number | undefined; greetingFont: string | null }) {
  const { t } = useI18n();
  return (
    <div className={`${FACE} border border-primary/40 bg-card text-foreground shadow-warm`} style={{ containerType: "inline-size" }}>
      <div className="flex items-center justify-between text-primary">
        <span className="font-display text-[1.1em] font-semibold tracking-[0.3em]">JOY</span>
        <span className="font-display text-[1.1em] font-semibold">
          {amount} {t("studio_credits_word")}
        </span>
      </div>
      {/* A fixed area: the whole greeting is sized to fit inside it. */}
      <div
        className="absolute flex items-center justify-center rounded-xl text-center text-muted-foreground outline-1 outline-offset-4 outline-dashed outline-primary/40"
        style={{ left: `${STANDARD_GREETING.x}%`, top: `${STANDARD_GREETING.y}%`, width: `${STANDARD_GREETING.w}%`, height: `${STANDARD_GREETING.h}%` }}
      >
        <span
          className="inline-block max-w-full"
          style={{
            ...giftTextStyle("greeting", greetingFont ? { ...STANDARD_GREETING, font: greetingFont } : STANDARD_GREETING),
            fontSize: `${greetingSize ?? fittedGiftSize(STANDARD_GREETING, greeting)}cqw`,
            color: "inherit",
            textShadow: "none",
          }}
        >
          {greeting}
        </span>
      </div>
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
  const [amount, setAmount] = useState<GiftAmount>(GIFT_AMOUNT_DEFAULT);
  const [open, setOpen] = useState(false);
  const [flipped, setFlipped] = useState(false);
  const [picking, setPicking] = useState(false);
  // undefined = follow the store's default design; null = the standard orange
  // card, chosen by the customer; otherwise a design from the library.
  // Kept apart from the amount, so choosing one never resets the other.
  const [chosen, setChosen] = useState<string | null | undefined>(undefined);
  const [broken, setBroken] = useState<string[]>([]);
  const [backBroken, setBackBroken] = useState(false);
  // The buyer's own greeting. `greeting` is the accepted text shown on the
  // card; `draft` and `keywords` are what is in the editor's fields. All three
  // live here, so flipping the card, closing the editor, or changing the
  // design or the amount never loses them. Nothing is sent to the server.
  const [greeting, setGreeting] = useState("");
  // The font of the buyer's own greeting only; null = the font of the card's
  // greeting area. Standard card texts never take it.
  const [greetingFont, setGreetingFont] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [keywords, setKeywords] = useState("");
  const [greetingMode, setGreetingMode] = useState<GiftGreetingMode>("manual");
  const [editing, setEditing] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  // What the card last drew of the buyer's own greeting, for the area it was measured in.
  const lastValid = useRef<ShownGreeting | null>(null);

  // The unfinished gift card is kept in this browser (gift-card-draft.ts). It
  // is read once after the page has loaded, and nothing is written before
  // that, so the empty starting state never replaces a saved draft.
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    const saved = loadGiftDraft();
    if (saved) {
      setAmount(saved.amount);
      setChosen(saved.design.choice === "default" ? undefined : saved.design.choice === "standard" ? null : saved.design.id);
      setGreeting(saved.greeting.text);
      setGreetingFont(saved.greeting.font);
      setGreetingMode(saved.editor.mode);
      setDraft(saved.editor.text);
      setKeywords(saved.editor.keywords);
    }
    setRestored(true);
  }, []);
  const current: GiftCardDraft = {
    version: 1,
    amount,
    design: chosen === undefined ? { choice: "default" } : chosen === null ? { choice: "standard" } : { choice: "library", id: chosen },
    greeting: { text: greeting, font: greetingFont },
    editor: { mode: greetingMode, text: draft, keywords },
  };
  useEffect(() => {
    if (restored) saveGiftDraft(current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restored, amount, chosen, greeting, greetingFont, greetingMode, draft, keywords]);
  const clearDraft = () => {
    setAmount(GIFT_AMOUNT_DEFAULT);
    setChosen(undefined);
    setGreeting("");
    setGreetingFont(null);
    setGreetingMode("manual");
    setDraft("");
    setKeywords("");
    lastValid.current = null;
    setConfirmClear(false);
    clearGiftDraft();
  };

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

  // Where the greeting is drawn on the reverse side shown now, and whether the
  // real text fits there — measured with the area's own font, width and height.
  const cardArea = back
    ? giftGreetingArea(back.layout, GIFT_BACK_LAYERS)
    : design ? giftGreetingArea(design.layout, BACK_SIDE_LAYERS) : STANDARD_GREETING;
  // The same area with the buyer's own font: this is what is measured and drawn.
  const area = greetingFont ? { ...cardArea, font: greetingFont } : cardArea;
  const areaKey = `${cardArea.x}|${cardArea.y}|${cardArea.w}|${cardArea.h}|${cardArea.size}|${cardArea.font}|${cardArea.plate}|${cardArea.align}`;
  const draftText = draft.trim();
  const draftFit = useGreetingFit(editing ? draftText : "", area);
  const savedFit = useGreetingFit(greeting, area);
  // The card shows the text being edited as soon as it fits, otherwise what it
  // showed last (the last text, font and size that did fit this area) or the
  // accepted greeting. A text that does not fit is never drawn (no clipping)
  // and is never replaced by other words: with nothing valid to show, the
  // area stays empty under the warning. Only a card without any personal
  // greeting carries the short neutral wish in the site language.
  const wantedText = editing && draftText ? draftText : greeting;
  const wantedFit = editing && draftText ? draftFit : savedFit;
  const kept = lastValid.current && lastValid.current.areaKey === areaKey && (editing || lastValid.current.text === greeting)
    ? lastValid.current : null;
  const personal: ShownGreeting | null =
    !wantedText ? null
      : typeof wantedFit === "number" ? { text: wantedText, size: wantedFit, font: greetingFont, areaKey }
      : kept ?? (greeting && typeof savedFit === "number" ? { text: greeting, size: savedFit, font: greetingFont, areaKey } : null);
  useEffect(() => {
    if (wantedText && typeof wantedFit === "number") lastValid.current = { text: wantedText, size: wantedFit, font: greetingFont, areaKey };
  }, [wantedText, wantedFit, greetingFont, areaKey]);
  const greetingSize = personal?.size;
  const personalFont = personal?.font ?? null;

  // Standard card texts follow the site language. The buyer's own greeting is
  // passed exactly as it was written and is never translated.
  const texts: GiftCardTexts = {
    brand: "JOY",
    title: t("gift_card_title"),
    amount: `${amount} ${t("studio_credits_word")}`,
    description: t("gift_card_back_desc"),
    greeting: personal?.text ?? (wantedText ? "" : t("gift_card_greeting_default")),
  };
  const face = (side: "front" | "back", shown: GiftDesignPublic | null): ReactNode =>
    side === "back" && back ? (
      <GiftDesignFace
        side="back"
        url={back.url}
        layout={back.layout}
        layers={GIFT_BACK_LAYERS}
        texts={{ ...texts, title: t("gift_card_name") }}
        {...(greetingSize ? { greetingSize } : {})}
        {...(personalFont ? { greetingFont: personalFont } : {})}
        onBroken={() => setBackBroken(true)}
      />
    ) : shown ? (
      <GiftDesignFace
        side={side}
        url={shown.url}
        layout={shown.layout}
        texts={texts}
        {...(greetingSize ? { greetingSize } : {})}
        {...(personalFont ? { greetingFont: personalFont } : {})}
        onBroken={() => setBroken((ids) => (ids.includes(shown.id) ? ids : [...ids, shown.id]))}
      />
    ) : side === "front" ? (
      <CardFront amount={amount} />
    ) : (
      <CardBack amount={amount} greeting={texts.greeting} greetingSize={greetingSize} greetingFont={personalFont} />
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

  const upcoming = ["gift_card_checkout"];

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
            <button
              type="button"
              aria-expanded={editing}
              onClick={() => {
                // An editor opened with empty fields starts from the accepted greeting.
                if (!editing && !draft) setDraft(greeting);
                if (!editing) setFlipped(true);
                setEditing((v) => !v);
              }}
              className={`inline-flex items-center justify-center gap-2 rounded-2xl border px-3 py-2 text-sm font-medium transition-colors ${
                editing ? "border-primary bg-primary/[0.06] text-foreground" : "border-border bg-background text-foreground hover:border-primary/60"
              }`}
            >
              <MessageSquareHeart className="h-4 w-4 text-primary" />
              {t(greeting ? "gift_card_edit_greeting" : "gift_card_add_greeting")}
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
          {editing && (
            <GiftGreetingEditor
              mode={greetingMode}
              onMode={setGreetingMode}
              draft={draft}
              onDraft={setDraft}
              keywords={keywords}
              onKeywords={setKeywords}
              font={greetingFont}
              onFont={setGreetingFont}
              cardFont={cardArea.font}
              fit={!draftText ? "empty" : draftFit === undefined ? "checking" : draftFit === null ? "too_long" : "ok"}
              saved={draftText !== "" && draftText === greeting}
              canRemove={greeting !== "" || draft !== ""}
              onAccept={() => {
                // Accepted only after the real text was measured and fits.
                if (typeof draftFit !== "number") return;
                setGreeting(draftText);
                setFlipped(true);
              }}
              onRemove={() => {
                setGreeting("");
                setDraft("");
                lastValid.current = null;
              }}
            />
          )}
          {!editing && greeting && savedFit === null && (
            <p role="alert" className="text-sm font-medium text-destructive">{t("gift_card_greeting_too_long")}</p>
          )}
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
          {restored && !isEmptyGiftDraft(current) && (
            confirmClear ? (
              <div role="alertdialog" aria-label={t("gift_card_draft_clear")} className="rounded-2xl border border-destructive/40 bg-background p-3">
                <p className="text-sm text-foreground">{t("gift_card_draft_clear_confirm")}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={clearDraft}
                    className="inline-flex items-center gap-2 rounded-full bg-destructive px-4 py-2 text-sm font-medium text-destructive-foreground"
                  >
                    {t("gift_card_draft_clear_yes")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="inline-flex items-center rounded-full border border-border bg-background px-4 py-2 text-sm font-medium text-foreground"
                  >
                    {t("gift_card_draft_clear_no")}
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="inline-flex items-center gap-2 justify-self-start rounded-full border border-border bg-background px-3 py-1.5 text-sm font-medium text-muted-foreground hover:border-destructive/60 hover:text-foreground"
              >
                <Trash2 className="h-4 w-4" />
                {t("gift_card_draft_clear")}
              </button>
            )
          )}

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
