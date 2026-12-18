import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Copy, Download, Eye, Gift, Link2, Loader2, MessageSquareHeart, Palette, RefreshCw, Send, ShoppingBag, Trash2 } from "lucide-react";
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
  GIFT_AMOUNTS, GIFT_AMOUNT_DEFAULT, clearGiftDraft, forgetGiftRecovery, isEmptyGiftDraft, loadGiftDraft, loadGiftRecovery,
  rememberGiftRecovery, saveGiftDraft,
  type GiftAmount, type GiftCardDraft, type GiftGreetingMode, type GiftRecovery,
} from "@/components/store/gift-card-draft";
import { GiftPictureHeld, giftPictureFile, renderGiftFrontImage } from "@/components/store/gift-card-image";
import { MarkingHoldNotice } from "@/components/content-marking/marking-hold";
import type { HoldKind } from "@/lib/content-marking/hold";
import { useGreetingFit } from "@/components/store/gift-greeting-fit";
import { useAuth } from "@/lib/auth/AuthContext";
import { CREDIT_BALANCE_KEY } from "@/lib/credits/useCreditBalance";
import {
  getGiftPictureExportFn, loadGiftCardDesigns, prepareGiftShareFn, storeGiftFinalPictureFn, purchaseGiftCardFn, saveGiftCustomizationFn,
} from "@/lib/gift-cards/gift-cards.functions";
import {
  GIFT_BACK_LAYERS, GIFT_LAYERS, GIFT_LAYER_SIDE, fittedGiftSize, giftGreetingArea,
  type GiftDesignPublic, type GiftLayer, type GiftPurchaseError, type GiftShareState, type PurchasedGift,
} from "@/lib/gift-cards/model";
import { giftShareMessage, readGiftShareLang } from "@/lib/gift-cards/share-message";
import { translateIn, useI18n } from "@/lib/i18n";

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
export const STANDARD_GREETING: GiftLayer = { x: 10, y: 24, w: 80, h: 40, size: 5, font: "display", color: "#000000", align: "center", plate: "none" };
export const BACK_SIDE_LAYERS = GIFT_LAYERS.filter((id) => GIFT_LAYER_SIDE[id] === "back");

/** A personal greeting as the card draws it: measured to fit `areaKey`'s area with this font and size. */
interface ShownGreeting { text: string; size: number; font: string | null; areaKey: string }

const FACE = "absolute inset-0 flex flex-col justify-between overflow-hidden rounded-2xl p-[7%]";

export function CardFront({ amount }: { amount: number }) {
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

export function CardBack({ amount, greeting, greetingSize, greetingFont }: { amount: number; greeting: string; greetingSize: number | undefined; greetingFont: string | null }) {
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
      // The greeting tools open only after the purchase: an unpaid card keeps
      // its amount and design, never a greeting.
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
  // answers "conflict": saving stops and nothing is overwritten. Autosave
  // never makes the gift "customized": only «Сохранить оформление» does
  // (confirmWanted), and the status shown is the one the server answered.
  const saveGift = useServerFn(saveGiftCustomizationFn);
  const payloadOf = (text: string) => JSON.stringify({
    designId: chosen ?? null,
    greeting: { text, font: greetingFont },
    editor: { mode: greetingMode, text: draft, keywords },
  });
  const payloadJson = payloadOf(greeting);
  const revision = useRef(gift?.revision ?? 0);
  const sentJson = useRef(payloadJson);
  const pendingJson = useRef<string | null>(null);
  const confirmWanted = useRef(false);
  const inflight = useRef<Promise<boolean> | null>(null);
  const stopped = useRef(false);
  const [saveState, setSaveState] = useState<GiftSaveState>("idle");
  const [customized, setCustomized] = useState(gift?.status === "customized");
  // The gift was saved at least once: its action reads «Продолжить оформление».
  const [started, setStarted] = useState((gift?.revision ?? 1) > 1);
  const unsaved = () => pendingJson.current !== null || confirmWanted.current;
  const runSaves = async (giftId: string): Promise<boolean> => {
    while (unsaved() && !stopped.current) {
      const json = pendingJson.current ?? sentJson.current;
      const confirm = confirmWanted.current;
      pendingJson.current = null;
      confirmWanted.current = false;
      sentJson.current = json;
      setSaveState("saving");
      const input = JSON.parse(json) as {
        designId: string | null; greeting: { text: string; font: string | null }; editor: { mode: GiftGreetingMode; text: string; keywords: string };
      };
      const result = await saveGift({ data: { id: giftId, revision: revision.current, confirm, ...input } }).catch(() => null);
      if (result?.ok) {
        revision.current = result.revision;
        setCustomized(result.customized);
        setStarted(true);
        // "Saved" is said only when the server holds everything this window has.
        if (pendingJson.current !== null) rememberGiftRecovery(giftId, revision.current, pendingJson.current);
        else {
          forgetGiftRecovery(giftId);
          if (!confirmWanted.current) setSaveState("saved");
        }
        continue;
      }
      // Not saved: the newest change and a requested confirmation stay queued.
      pendingJson.current = pendingJson.current ?? json;
      confirmWanted.current = confirmWanted.current || confirm;
      if (result && result.code === "conflict") {
        stopped.current = true;
        setSaveState("conflict");
      } else {
        setSaveState(result && result.code === "design_unavailable" ? "design_gone" : "error");
      }
      return false;
    }
    return !unsaved();
  };
  /** Sends everything unsaved; true only when the server confirmed all of it. */
  const flushSaves = async (): Promise<boolean> => {
    if (!gift) return true;
    while (unsaved() && !stopped.current) {
      inflight.current ??= runSaves(gift.id).finally(() => { inflight.current = null; });
      if (!(await inflight.current)) return false;
    }
    return !unsaved();
  };
  useEffect(() => {
    if (!gift || stopped.current) return;
    if (payloadJson === sentJson.current && pendingJson.current === null) return;
    pendingJson.current = payloadJson;
    // Until the server confirms it, the change is also kept in this browser,
    // so a closed tab can offer it back; it is removed once saved.
    rememberGiftRecovery(gift.id, revision.current, payloadJson);
    setSaveState("saving");
    const timer = window.setTimeout(() => void flushSaves(), 900);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payloadJson]);

  // Changes a closed tab left unsaved are offered back, never applied by themselves.
  const [recovery, setRecovery] = useState<GiftRecovery | null>(null);
  useEffect(() => {
    if (!gift) return;
    const found = loadGiftRecovery(gift.id, gift.revision);
    if (found && JSON.stringify(found) !== payloadJson) setRecovery(found);
    else if (found) forgetGiftRecovery(gift.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const restoreRecovery = () => {
    if (!recovery) return;
    setChosen(recovery.designId);
    setGreeting(recovery.greeting.text);
    setGreetingFont(recovery.greeting.font);
    setGreetingMode(recovery.editor.mode);
    setDraft(recovery.editor.text);
    setKeywords(recovery.editor.keywords);
    setRecovery(null);
  };

  // «Сохранить оформление»: the owner's explicit confirmation. A card without
  // a personal greeting is confirmed only after the owner agrees to the
  // neutral wish; a greeting that does not fit is never confirmed.
  const [askNeutral, setAskNeutral] = useState(false);
  const [confirmBlocked, setConfirmBlocked] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const confirmSave = async (neutralAccepted = false) => {
    if (!gift || confirming || stopped.current) return;
    // What is typed in the open editor is what the card shows, so it is the greeting being confirmed.
    const typed = editing && draftText && draftText !== greeting ? draftText : null;
    const fit = typed ? draftFit : greeting ? savedFit : 0;
    if (fit === undefined) return;
    setConfirmBlocked(fit === null);
    if (fit === null) return;
    const text = typed ?? greeting;
    if (!text && !neutralAccepted) {
      setAskNeutral(true);
      return;
    }
    setAskNeutral(false);
    if (typed) setGreeting(typed);
    pendingJson.current = payloadOf(text);
    confirmWanted.current = true;
    setConfirming(true);
    // A confirmation that did not reach the server is dropped: later autosaves
    // must not confirm a card the owner has since changed. The text stays queued.
    if (!(await flushSaves())) confirmWanted.current = false;
    setConfirming(false);
  };

  // Closing through the window first finishes saving. When that fails the
  // window stays open with everything entered; leaving without saving is the
  // owner's own choice.
  const [closing, setClosing] = useState(false);
  const [closeFailed, setCloseFailed] = useState(false);
  const requestClose = async () => {
    if (!gift) {
      setOpen(false);
      return;
    }
    if (closing) return;
    setClosing(true);
    const saved = await flushSaves();
    setClosing(false);
    setCloseFailed(!saved);
    if (!saved) return;
    setOpen(false);
    onChanged?.();
  };
  const closeUnsaved = () => {
    confirmWanted.current = false;
    setCloseFailed(false);
    setOpen(false);
  };
  // The status is shown as "saved" only while nothing is waiting for the server.
  const shownCustomized = customized && (saveState === "idle" || saveState === "saved");

  // ---- Purchased gift: preparing it for sending, and its link ----
  // Preparation freezes the saved gift on the server and gives its one
  // recipient link; from then on the gift is shown, never edited. The link is
  // the server's: nothing here makes, renews or re-enables a token.
  const prepareShare = useServerFn(prepareGiftShareFn);
  const [share, setShare] = useState<GiftShareState | null>(gift?.share ?? null);
  const locked = share !== null;
  const redeemed = gift?.status === "redeemed";
  const [shareAsk, setShareAsk] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const shareUrl = !redeemed && share?.active && share.token ? `${window.location.origin}/gift/${share.token}` : null;
  // The message is written in the language saved with the gift at preparation, whatever the interface shows now.
  const shareLang = share?.language ?? readGiftShareLang(lang) ?? "en";
  const shareMessage = shareUrl ? giftShareMessage(shareLang, shareUrl) : null;
  const statusKey = redeemed ? "gift_status_redeemed" : locked ? "gift_status_prepared" : shownCustomized ? "gift_status_customized" : "gift_status_awaiting";
  const prepare = async () => {
    if (!gift || shareBusy) return;
    setShareBusy(true);
    setShareError(null);
    // Only a gift whose every change is saved and confirmed is prepared; the server checks both again.
    const saved = await flushSaves();
    const language = readGiftShareLang(lang) ?? "en";
    const result = saved ? await prepareShare({ data: { id: gift.id, revision: revision.current, language } }).catch(() => null) : null;
    setShareBusy(false);
    if (result?.ok) {
      setShare(result.share);
      setShareAsk(false);
      onChanged?.();
      return;
    }
    setShareError(result && !result.ok && (result.code === "not_customized" || result.code === "conflict") ? "gift_prepare_not_saved" : "gift_prepare_failed");
  };

  // The picture that is sent: this gift's own front side with its standard
  // texts, drawn once when the link is known — a device's share sheet opens
  // only straight from the click, so the file must be ready before it.
  const shareToken = shareUrl ? share?.token ?? null : null;
  const giftLayout = gift?.design?.layout ?? null;
  const [cardFile, setCardFile] = useState<File | "failed" | null>(null);
  // Why the picture may not leave yet, when its AI content marking is still missing.
  const [cardHold, setCardHold] = useState<HoldKind | null>(null);
  const [pictureTry, setPictureTry] = useState(0);
  const pictureRule = useServerFn(getGiftPictureExportFn);
  const storePicture = useServerFn(storeGiftFinalPictureFn);
  const giftId = gift?.id ?? null;
  const [shareNote, setShareNote] = useState<string | null>(null);
  // Shown once the device's share sheet has taken the picture and closed: the
  // site cannot know what the chosen app sent, so it only reminds about the link.
  const [linkReminder, setLinkReminder] = useState(false);
  useEffect(() => {
    if (!shareToken) return;
    let live = true;
    setCardFile(null);
    setCardHold(null);
    const drawing = {
      token: shareToken, layout: giftLayout, amount,
      title: translateIn(shareLang, "gift_card_title"), creditsWord: translateIn(shareLang, "studio_credits_word"),
    };
    // The server decides which file may leave; while AI content marking is off it is the
    // browser's own drawing, exactly as before.
    (giftId ? giftPictureFile({ rule: pictureRule, store: storePicture }, giftId, drawing) : renderGiftFrontImage(drawing)).then(
      (file) => { if (live) setCardFile(file); },
      (error) => {
        if (!live) return;
        setCardHold(error instanceof GiftPictureHeld ? error.hold : null);
        setCardFile("failed");
      },
    );
    return () => { live = false; };
  }, [shareToken, giftLayout, amount, shareLang, giftId, pictureRule, storePicture, pictureTry]);
  const copyMessage = async () => {
    if (!shareMessage) return;
    try {
      await navigator.clipboard.writeText(shareMessage);
      toast.success(t("gift_share_message_copied"));
    } catch {
      // The message stays visible in its field for copying by hand.
      toast.message(t("gift_share_message_manual"));
    }
  };
  const downloadCard = () => {
    if (!(cardFile instanceof File)) return;
    const address = URL.createObjectURL(cardFile);
    const link = document.createElement("a");
    link.href = address;
    link.download = cardFile.name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(address), 60_000);
  };
  const sendGift = async () => {
    if (!shareMessage) return;
    setShareNote(null);
    setLinkReminder(false);
    const aborted = (err: unknown) => err instanceof DOMException && err.name === "AbortError";
    if (typeof navigator.share === "function") {
      const files = cardFile instanceof File ? [cardFile] : null;
      if (files && typeof navigator.canShare === "function" && navigator.canShare({ files })) {
        try {
          // The link is inside the message; the receiving app decides whether it keeps the text next to the picture.
          await navigator.share({ files, text: shareMessage });
          setLinkReminder(true);
          return;
        } catch (err) {
          // The owner closed the device's share sheet: nothing else to do.
          if (aborted(err)) return;
        }
      }
      try {
        await navigator.share({ text: shareMessage });
        setShareNote("gift_share_note_text_only");
        return;
      } catch (err) {
        if (aborted(err)) return;
      }
    }
    setShareNote("gift_share_note_manual");
  };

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
        // A gift is bought without a greeting; it is written afterwards in «Мои подарки».
        greeting: { text: "", font: null }, editor: { mode: "manual", text: "", keywords: "" },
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
            {t(statusKey)}
          </span>
        </div>
        {!locked && (
          <button
            type="button"
            onClick={openEditor}
            className="mt-4 inline-flex items-center justify-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
          >
            <MessageSquareHeart className="h-4 w-4" />
            {t(customized || started ? "gift_action_continue" : "gift_action_start")}
          </button>
        )}
        {!locked && (
          <>
            <button
              type="button"
              disabled={!shownCustomized || shareBusy}
              aria-expanded={shareAsk}
              onClick={() => {
                setShareError(null);
                setShareAsk((v) => !v);
              }}
              className="mt-2 inline-flex items-center justify-center gap-2 rounded-full border border-primary/50 bg-background px-4 py-2 text-sm font-medium text-foreground disabled:opacity-60"
            >
              <Send className="h-4 w-4" />
              {t("gift_prepare")}
            </button>
            {!shownCustomized && <p className="mt-1 text-xs text-muted-foreground">{t("gift_prepare_hint")}</p>}
          </>
        )}
        {locked && (
          <>
            <p className="mt-3 text-sm font-medium text-foreground">
              {t(redeemed ? "gift_redeemed_note" : share.active ? "gift_link_active" : "gift_link_disabled")}
            </p>
            {!redeemed && share.active && !shareUrl && <p role="alert" className="mt-1 text-sm text-destructive">{t("gift_link_unreadable")}</p>}
            {shareMessage && (
              <>
                <button
                  type="button"
                  onClick={() => void sendGift()}
                  className="mt-2 inline-flex items-center justify-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
                >
                  <Send className="h-4 w-4" />
                  {t("gift_share_send")}
                </button>
                {linkReminder && (
                  <div role="status" className="mt-2 rounded-2xl border-2 border-primary bg-primary/10 px-4 py-3">
                    <p className="flex items-center gap-2 text-base font-semibold text-foreground">
                      <Link2 className="h-5 w-5 shrink-0 text-primary" />
                      {t("gift_share_reminder_title")}
                    </p>
                    <p className="mt-2 text-sm text-foreground">{t("gift_share_reminder_body")}</p>
                    <p className="mt-2 text-sm text-foreground">{t("gift_share_reminder_why")}</p>
                    <button
                      type="button"
                      onClick={() => void copyMessage()}
                      className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
                    >
                      <Copy className="h-4 w-4" />
                      {t("gift_share_copy_message")}
                    </button>
                    <p className="mt-2 text-xs text-muted-foreground">{t("gift_share_reminder_how")}</p>
                  </div>
                )}
                {shareNote && <p role="status" className="mt-2 rounded-xl border border-primary/40 bg-primary/[0.06] px-3 py-2 text-sm text-foreground">{t(shareNote)}</p>}
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    disabled={!(cardFile instanceof File)}
                    onClick={downloadCard}
                    className="inline-flex items-center justify-center gap-2 rounded-full border border-border bg-background px-4 py-2 text-sm font-medium text-foreground disabled:opacity-60"
                  >
                    {cardFile === null ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                    {t("gift_share_download")}
                  </button>
                  <button
                    type="button"
                    onClick={() => void copyMessage()}
                    className="inline-flex items-center justify-center gap-2 rounded-full border border-border bg-background px-4 py-2 text-sm font-medium text-foreground"
                  >
                    <Copy className="h-4 w-4" />
                    {t("gift_share_copy_message")}
                  </button>
                </div>
                {cardFile === "failed" && (cardHold
                  ? <div className="mt-2"><MarkingHoldNotice kind={cardHold} t={t} onRetry={() => setPictureTry((n) => n + 1)} /></div>
                  : <p role="alert" className="mt-1 text-xs text-destructive">{t("gift_share_image_failed")}</p>)}
                <textarea
                  readOnly
                  rows={7}
                  value={shareMessage}
                  aria-label={t("gift_share_message_label")}
                  onFocus={(event) => event.currentTarget.select()}
                  className="mt-2 w-full min-w-0 resize-none rounded-xl border border-border bg-background px-3 py-2 text-xs text-muted-foreground"
                />
              </>
            )}
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setFlipped(false);
                  setOpen(true);
                }}
                className="inline-flex items-center gap-2 rounded-full border border-border bg-background px-3 py-1.5 text-sm font-medium text-foreground"
              >
                <Eye className="h-4 w-4" />
                {t("gift_card_open")}
              </button>
            </div>
          </>
        )}
        {shareAsk && (
          <div role="alertdialog" aria-label={t("gift_prepare")} className="mt-2 rounded-2xl border border-primary/40 bg-background p-3">
            <p className="text-sm text-foreground">{t("gift_prepare_confirm")}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={shareBusy}
                onClick={() => void prepare()}
                className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-60"
              >
                {shareBusy && <Loader2 className="h-4 w-4 animate-spin" />}
                {t("gift_prepare_yes")}
              </button>
              <button
                type="button"
                disabled={shareBusy}
                onClick={() => setShareAsk(false)}
                className="inline-flex items-center rounded-full border border-border bg-background px-4 py-2 text-sm font-medium text-foreground disabled:opacity-60"
              >
                {t("gift_card_draft_clear_no")}
              </button>
            </div>
          </div>
        )}
        {shareError && <p role="alert" className="mt-2 text-sm font-medium text-destructive">{t(shareError)}</p>}
      </article>
      ) : (
      <article className="relative flex flex-col rounded-3xl border border-border bg-card/70 p-5">
        {/* The whole front of the card, as wide as the tile, in the card's own 8:5 shape. */}
        <button
          type="button"
          onClick={() => {
            setFlipped(false);
            setOpen(true);
          }}
          aria-label={t("gift_card_open")}
          className="relative aspect-[8/5] w-full rounded-2xl text-[9px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:text-[13px]"
        >
          {face("front", design)}
        </button>
        <div className="mt-4 grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3">
          <h2 className="min-w-0 truncate font-display text-xl font-semibold tracking-tight">
            {t("gift_card_name")}
          </h2>
          <div className="inline-flex shrink-0 items-center gap-1.5 text-sm font-medium text-foreground">
            <Gift className="h-3.5 w-3.5 text-primary" />
            {amount} {t("studio_credits_word")}
          </div>
        </div>
        <p className="mt-2 text-sm text-muted-foreground">{t("gift_card_desc")}</p>
        <div className="mt-4">
          <AmountSelector amount={storeAmount} onChange={setAmount} />
        </div>
        <button
          type="button"
          onClick={() => {
            setFlipped(false);
            setOpen(true);
          }}
          className="mt-4 inline-flex items-center justify-center gap-2 rounded-full border border-primary/50 bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-primary/[0.06]"
        >
          {t("gift_card_open")}
        </button>
      </article>
      )}

      <Dialog
        open={open}
        onOpenChange={(next) => {
          // Closing a purchased gift finishes its last save first (requestClose).
          if (next) setOpen(true);
          else void requestClose();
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

          {/* A prepared gift is frozen: it is only shown and flipped. */}
          {!locked && (
          <div className="grid gap-2 sm:grid-cols-2">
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
            {/* Writing, dictating, generating and styling the greeting belong to a purchased gift only. */}
            {gift && (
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
            )}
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
          )}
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
          {gift && !locked && recovery && (
            <div role="alertdialog" aria-label={t("gift_recovery_found")} className="rounded-2xl border border-primary/40 bg-background p-3">
              <p className="text-sm text-foreground">{t("gift_recovery_found")}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={restoreRecovery}
                  className="inline-flex items-center rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
                >
                  {t("gift_recovery_restore")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    forgetGiftRecovery(gift.id);
                    setRecovery(null);
                  }}
                  className="inline-flex items-center rounded-full border border-border bg-background px-4 py-2 text-sm font-medium text-foreground"
                >
                  {t("gift_recovery_discard")}
                </button>
              </div>
            </div>
          )}
          {gift && (
            <span className="justify-self-start rounded-full bg-secondary px-3 py-1 text-xs font-medium text-foreground">
              {t(statusKey)}
            </span>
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
              {closeFailed && saveState !== "saving" && saveState !== "saved" && (
                <>
                  {" "}
                  <button type="button" onClick={closeUnsaved} className="font-medium text-foreground underline underline-offset-4">
                    {t("gift_close_unsaved")}
                  </button>
                </>
              )}
            </p>
          )}
          {gift && !locked && editing && (
            <GiftGreetingEditor
              giftId={gift.id}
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
          {!gift && <p className="text-sm text-foreground">{t("gift_card_greeting_after")}</p>}
          <p className="text-xs text-muted-foreground">{t(gift ? (locked ? "gift_note_prepared" : "gift_note_purchased") : "gift_card_soon_note")}</p>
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

          {gift && confirmBlocked && (
            <p role="alert" className="text-sm font-medium text-destructive">{t("gift_card_greeting_too_long")}</p>
          )}
          {gift && askNeutral && (
            <div role="alertdialog" aria-label={t("gift_confirm_save")} className="rounded-2xl border border-primary/40 bg-background p-3">
              <p className="text-sm text-foreground">{t("gift_confirm_neutral")}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void confirmSave(true)}
                  className="inline-flex items-center rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
                >
                  {t("gift_confirm_yes")}
                </button>
                <button
                  type="button"
                  onClick={() => setAskNeutral(false)}
                  className="inline-flex items-center rounded-full border border-border bg-background px-4 py-2 text-sm font-medium text-foreground"
                >
                  {t("gift_card_draft_clear_no")}
                </button>
              </div>
            </div>
          )}
          {gift && !locked && (
            <button
              type="button"
              disabled={confirming || closing || saveState === "conflict"}
              onClick={() => void confirmSave()}
              className="inline-flex items-center justify-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-60"
            >
              {confirming && <Loader2 className="h-4 w-4 animate-spin" />}
              {t("gift_confirm_save")}
            </button>
          )}
          <DialogClose asChild>
            <button
              type="button"
              disabled={closing}
              className={`inline-flex items-center justify-center gap-2 rounded-full px-4 py-2 text-sm font-medium disabled:opacity-60 ${
                gift ? "border border-border bg-background text-foreground" : "bg-primary text-primary-foreground"
              }`}
            >
              {closing && <Loader2 className="h-4 w-4 animate-spin" />}
              {t(closing ? "gift_save_saving" : "gift_card_close")}
            </button>
          </DialogClose>
        </DialogContent>
      </Dialog>
    </>
  );
}
