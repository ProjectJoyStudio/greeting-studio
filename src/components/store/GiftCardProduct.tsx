import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Gift, Loader2, MessageSquareHeart, Palette, RefreshCw, ShoppingBag, Trash2 } from "lucide-react";
import { toast } from "sonner";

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
import { useAuth } from "@/lib/auth/AuthContext";
import { CREDIT_BALANCE_KEY } from "@/lib/credits/useCreditBalance";
import { loadGiftCardDesigns, purchaseGiftCardFn, saveGiftCustomizationFn } from "@/lib/gift-cards/gift-cards.functions";
import {
  GIFT_BACK_LAYERS, GIFT_LAYERS, GIFT_LAYER_SIDE, fittedGiftSize, giftGreetingArea,
  type GiftDesignPublic, type GiftLayer, type GiftPurchaseError, type PurchasedGift,
} from "@/lib/gift-cards/model";
import { useI18n } from "@/lib/i18n";

// One component, two uses. In the store it is the unpaid preview: its draft
// lives in this browser and «Купить за кредиты» buys the card for exactly its
// credit amount. With `gift` it is a purchased gift in «Мои подарки»: the
// amount is fixed, the state comes from the server and is saved back there,
// and the browser draft is neither read nor written.
type GiftSaveState = "idle" | "saving" | "saved" | "error" | "conflict" | "design_gone";
const SAVE_TEXT: Record<Exclude<GiftSaveState, "idle">, string> = {
  saving: "gift_save_saving", saved: "gift_save_saved", error: "gift_save_error", conflict: "gift_save_conflict", design_gone: "gift_card_buy_design_gone",
};
const BUY_ERROR_TEXT: Record<GiftPurchaseError, string> = {
  insufficient_credits: "gift_card_buy_insufficient", design_unavailable: "gift_card_buy_design_gone", unavailable: "gift_card_buy_failed",
};

/** The greeting area of the standard orange card's reverse side (no library picture). Colour comes from the site theme. */
const STANDARD_GREETING: GiftLayer = { x: 10, y: 24, w: 80, h: 40, size: 5, font: "display", color: "#000000", align: "center", plate: "none" };
const BACK_SIDE_LAYERS = GIFT_LAYERS.filter((id) => GIFT_LAYER_SIDE[id] === "back");

/** A personal greeting as the card draws it: measured to fit `areaKey`'s area with this font and size. */
interface ShownGreeting { text: string; size: number; font: string | null; areaKey: string }

const FACE = "absolute inset-0 flex flex-col justify-between overflow-hidden rounded-2xl p-[7%]";

function CardFront({ amount }: { amount: number }) {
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

function CardBack({ amount, greeting, greetingSize, greetingFont }: { amount: number; greeting: string; greetingSize: number | undefined; greetingFont: string | null }) {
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

export function GiftCardProduct({ gift, highlighted = false, onChanged, onReload }: {
  /** A purchased gift from «Мои подарки»; without it this is the store's unpaid preview. */
  gift?: PurchasedGift;
  highlighted?: boolean;
  /** The gift was saved on the server: the list may refresh. */
  onChanged?: () => void;
  /** The gift was changed elsewhere: load the saved version again. */
  onReload?: () => void;
} = {}) {
  const { t, lang } = useI18n();
  const { isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [storeAmount, setAmount] = useState<GiftAmount>(GIFT_AMOUNT_DEFAULT);
  // A purchased gift keeps the amount it was bought with; it cannot be changed.
  const amount: number = gift ? gift.amount : storeAmount;
  const [open, setOpen] = useState(false);
  const [flipped, setFlipped] = useState(false);
  const [picking, setPicking] = useState(false);
  // undefined = follow the store's default design; null = the standard orange
  // card, chosen by the customer; otherwise a design from the library.
  // Kept apart from the amount, so choosing one never resets the other.
  const [chosen, setChosen] = useState<string | null | undefined>(gift ? (gift.design?.id ?? null) : undefined);
  const [broken, setBroken] = useState<string[]>([]);
  const [backBroken, setBackBroken] = useState(false);
  // The buyer's own greeting. `greeting` is the accepted text shown on the
  // card; `draft` and `keywords` are what is in the editor's fields. All three
  // live here, so flipping the card, closing the editor, or changing the
  // design or the amount never loses them. A purchased gift starts from what
  // the server holds; the store preview starts empty and takes the browser draft.
  const [greeting, setGreeting] = useState(gift?.greeting.text ?? "");
  // The font of the buyer's own greeting only; null = the font of the card's
  // greeting area. Standard card texts never take it.
  const [greetingFont, setGreetingFont] = useState<string | null>(gift?.greeting.font ?? null);
  const [draft, setDraft] = useState(gift?.editor.text ?? "");
  const [keywords, setKeywords] = useState(gift?.editor.keywords ?? "");
  const [greetingMode, setGreetingMode] = useState<GiftGreetingMode>(gift?.editor.mode ?? "manual");
  const [editing, setEditing] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  // What the card last drew of the buyer's own greeting, for the area it was measured in.
  const lastValid = useRef<ShownGreeting | null>(null);

  // The unpaid card of the store is kept in this browser (gift-card-draft.ts).
  // It is read once after the page has loaded, and nothing is written before
  // that, so the empty starting state never replaces a saved draft. A
  // purchased gift never reads or writes it: its data is the server's.
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    const saved = gift ? null : loadGiftDraft();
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const current: GiftCardDraft = {
    version: 1,
    amount: storeAmount,
    design: chosen === undefined ? { choice: "default" } : chosen === null ? { choice: "standard" } : { choice: "library", id: chosen },
    greeting: { text: greeting, font: greetingFont },
    editor: { mode: greetingMode, text: draft, keywords },
  };
  useEffect(() => {
    if (restored && !gift) saveGiftDraft(current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restored, storeAmount, chosen, greeting, greetingFont, greetingMode, draft, keywords]);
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
  // A purchased gift keeps its own design, with the text layout it was chosen
  // with, even when the administrator has since hidden or changed it.
  const own = gift?.design ?? null;
  const offered = catalog?.designs ?? [];
  const designs = (own ? [own, ...offered.filter((d) => d.id !== own.id)] : offered).filter((d) => !broken.includes(d.id));
  const wanted = chosen === undefined ? (catalog?.defaultId ?? null) : chosen;
  // The standard orange card is the fallback whenever no library design can be shown.
  const design = designs.find((d) => d.id === wanted) ?? null;
  const categories = [...new Set(designs.map((d) => d.category))];
  // The one common reverse side, when the administrator has published it;
  // otherwise every card keeps the reverse side it had before. A purchased
  // gift keeps the reverse side recorded at its purchase.
  const back = backBroken ? null : gift ? gift.back : (catalog?.back ?? null);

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

  // ---- Purchased gift: saving to the server ----
  // Every change is saved shortly after it is made, one request at a time,
  // always against the revision this window holds. A gift changed elsewhere
  // answers "conflict": saving stops and nothing is overwritten.
  const saveGift = useServerFn(saveGiftCustomizationFn);
  const payloadJson = JSON.stringify({
    designId: chosen ?? null,
    greeting: { text: greeting, font: greetingFont },
    editor: { mode: greetingMode, text: draft, keywords },
  });
  const revision = useRef(gift?.revision ?? 0);
  const sentJson = useRef(payloadJson);
  const pendingJson = useRef<string | null>(null);
  const inflight = useRef<Promise<void> | null>(null);
  const stopped = useRef(false);
  const [saveState, setSaveState] = useState<GiftSaveState>("idle");
  const [customized, setCustomized] = useState(gift?.status === "customized");
  const runSaves = async (giftId: string): Promise<void> => {
    while (pendingJson.current !== null && !stopped.current) {
      const json = pendingJson.current;
      pendingJson.current = null;
      sentJson.current = json;
      setSaveState("saving");
      const input = JSON.parse(json) as {
        designId: string | null; greeting: { text: string; font: string | null }; editor: { mode: GiftGreetingMode; text: string; keywords: string };
      };
      const result = await saveGift({ data: { id: giftId, revision: revision.current, ...input } }).catch(() => null);
      if (result?.ok) {
        revision.current = result.revision;
        setCustomized(true);
        setSaveState("saved");
        continue;
      }
      if (result && result.code === "conflict") {
        stopped.current = true;
        setSaveState("conflict");
        return;
      }
      if (result && result.code === "design_unavailable") {
        setSaveState("design_gone");
        return;
      }
      // Not saved: the newest change stays queued for the next attempt.
      pendingJson.current = pendingJson.current ?? json;
      setSaveState("error");
      return;
    }
  };
  const flushSaves = (): Promise<void> => {
    if (!gift) return Promise.resolve();
    inflight.current ??= runSaves(gift.id).finally(() => { inflight.current = null; });
    return inflight.current;
  };
  useEffect(() => {
    if (!gift || stopped.current) return;
    if (payloadJson === sentJson.current && pendingJson.current === null) return;
    pendingJson.current = payloadJson;
    const timer = window.setTimeout(() => void flushSaves(), 900);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payloadJson]);

  // ---- Store preview: buying the card for credits ----
  // One key per purchase attempt: a repeated click or a retry of the same
  // card sends the same key, and the server never charges it twice.
  const purchase = useServerFn(purchaseGiftCardFn);
  const [confirmBuy, setConfirmBuy] = useState(false);
  const [buying, setBuying] = useState(false);
  const [buyError, setBuyError] = useState<GiftPurchaseError | null>(null);
  const buyBusy = useRef(false);
  const buyKey = useRef<{ card: string; key: string } | null>(null);
  async function buy() {
    if (gift || buyBusy.current) return;
    buyBusy.current = true;
    setBuying(true);
    setBuyError(null);
    const card = `${storeAmount}|${design?.id ?? "standard"}`;
    const purchaseKey = buyKey.current?.card === card ? buyKey.current.key : crypto.randomUUID();
    buyKey.current = { card, key: purchaseKey };
    try {
      const result = await purchase({ data: {
        amount: storeAmount, designId: design?.id ?? null, purchaseKey,
        greeting: { text: greeting, font: greetingFont }, editor: { mode: greetingMode, text: draft, keywords },
      } });
      if (!result.ok) {
        setBuyError(result.code);
        return;
      }
      // Only now — the debit and the gift are committed — leave for «Мои подарки».
      buyKey.current = null;
      setConfirmBuy(false);
      void queryClient.invalidateQueries({ queryKey: CREDIT_BALANCE_KEY });
      void queryClient.invalidateQueries({ queryKey: ["credit-transactions"] });
      void queryClient.invalidateQueries({ queryKey: ["my-gifts"] });
      toast.success(t("gift_card_bought"));
      setOpen(false);
      await navigate({ to: "/dashboard/gifts", search: { gift: result.giftId } });
    } catch {
      // The answer was lost: the same key stays, so trying again cannot charge twice.
      setBuyError("unavailable");
    } finally {
      buyBusy.current = false;
      setBuying(false);
    }
  }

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

  const openEditor = () => {
    // An editor opened with empty fields starts from the accepted greeting.
    if (!draft) setDraft(greeting);
    setFlipped(true);
    setEditing(true);
    setOpen(true);
  };

  return (
    <>
      {gift ? (
      <article
        id={`gift-${gift.id}`}
        className={`relative flex flex-col rounded-3xl border bg-card/70 p-5 ${highlighted ? "border-primary ring-2 ring-primary/40" : "border-border"}`}
      >
        <button
          type="button"
          onClick={() => {
            setFlipped(false);
            setOpen(true);
          }}
          aria-label={t("gift_card_open")}
          className="relative aspect-[8/5] w-full rounded-2xl text-[8px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {face("front", design)}
        </button>
        <div className="mt-4 grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
          <div className="min-w-0">
            <h2 className="truncate font-display text-lg font-semibold tracking-tight">{t("gift_card_name")}</h2>
            <div className="mt-1 text-sm font-medium text-foreground">{amount} {t("studio_credits_word")}</div>
            <div className="mt-1 text-xs text-muted-foreground">
              {t("gift_purchased_on")} {new Date(gift.purchasedAt).toLocaleDateString(lang)}
            </div>
          </div>
          <span className="shrink-0 rounded-full bg-secondary px-3 py-1 text-xs font-medium text-foreground">
            {t(customized ? "gift_status_customized" : "gift_status_awaiting")}
          </span>
        </div>
        <button
          type="button"
          onClick={openEditor}
          className="mt-4 inline-flex items-center justify-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
        >
          <MessageSquareHeart className="h-4 w-4" />
          {t(customized ? "gift_action_continue" : "gift_action_start")}
        </button>
      </article>
      ) : (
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
          <AmountSelector amount={storeAmount} onChange={setAmount} />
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
      )}

      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          // Closing a purchased gift finishes its last save before the list refreshes.
          if (!next && gift) void flushSaves().then(() => onChanged?.());
        }}
      >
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
            {gift ? (
              <span className="text-sm font-medium text-foreground">{amount} {t("studio_credits_word")}</span>
            ) : (
              <AmountSelector amount={storeAmount} onChange={setAmount} />
            )}
            <button
              type="button"
              onClick={() => setFlipped((v) => !v)}
              className="inline-flex items-center gap-2 rounded-full border border-border bg-background px-3 py-1.5 text-sm font-medium hover:border-primary/60"
            >
              <RefreshCw className="h-4 w-4" />
              {t("gift_card_flip")}
            </button>
          </div>

          <div className={`grid gap-2 ${gift ? "sm:grid-cols-2" : "sm:grid-cols-3"}`}>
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
            {!gift && (
              <button
                type="button"
                aria-expanded={confirmBuy}
                onClick={() => {
                  setBuyError(null);
                  setConfirmBuy((v) => !v);
                }}
                className="inline-flex items-center justify-center gap-2 rounded-2xl bg-primary px-3 py-2 text-sm font-medium text-primary-foreground"
              >
                <ShoppingBag className="h-4 w-4" />
                {t("gift_card_buy")}
              </button>
            )}
          </div>
          {!gift && confirmBuy && (
            <div role="alertdialog" aria-label={t("gift_card_buy")} className="rounded-2xl border border-primary/40 bg-background p-3">
              {isAuthenticated ? (
                <>
                  <p className="text-sm text-foreground">{t("gift_card_buy_confirm").replace("{n}", String(amount))}</p>
                  {buyError && (
                    <p role="alert" className="mt-2 text-sm font-medium text-destructive">{t(BUY_ERROR_TEXT[buyError])}</p>
                  )}
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={buying}
                      onClick={() => void buy()}
                      className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-60"
                    >
                      {buying && <Loader2 className="h-4 w-4 animate-spin" />}
                      {t(buying ? "gift_card_buying" : "gift_card_buy_yes")}
                    </button>
                    <button
                      type="button"
                      disabled={buying}
                      onClick={() => setConfirmBuy(false)}
                      className="inline-flex items-center rounded-full border border-border bg-background px-4 py-2 text-sm font-medium text-foreground disabled:opacity-60"
                    >
                      {t("gift_card_draft_clear_no")}
                    </button>
                  </div>
                </>
              ) : (
                <p className="text-sm text-foreground">
                  {t("gift_card_buy_signin")}{" "}
                  <Link to="/login" className="font-medium underline underline-offset-4">{t("gift_card_greeting_login")}</Link>
                </p>
              )}
            </div>
          )}
          {gift && saveState !== "idle" && (
            <p
              role={saveState === "saving" || saveState === "saved" ? "status" : "alert"}
              className={`text-sm ${saveState === "saving" || saveState === "saved" ? "text-muted-foreground" : "font-medium text-destructive"}`}
            >
              {t(SAVE_TEXT[saveState])}{" "}
              {saveState === "error" && (
                <button type="button" onClick={() => void flushSaves()} className="font-medium text-foreground underline underline-offset-4">
                  {t("gift_save_retry")}
                </button>
              )}
              {saveState === "conflict" && (
                <button type="button" onClick={() => onReload?.()} className="font-medium text-foreground underline underline-offset-4">
                  {t("gift_save_reload")}
                </button>
              )}
            </p>
          )}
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
          <p className="text-xs text-muted-foreground">{t(gift ? "gift_note_purchased" : "gift_card_soon_note")}</p>
          {!gift && restored && !isEmptyGiftDraft(current) && (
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
