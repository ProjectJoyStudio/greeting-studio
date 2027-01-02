import { getCardPromptSettings } from "@/lib/greeting-card/prompt.functions";
import { cardPromptText, isCardPromptError } from "@/lib/greeting-card/prompt-i18n";
import { CardPhotosPanel } from "@/components/greeting-card/CardPhotosPanel";
import { cardAllowanceText, independentCardText } from "@/lib/greeting-card/independent-copy";
import { photoCopy } from "@/lib/greeting-card/photos-i18n";
import { useQueuedGeneration } from "@/lib/generation-queue/use-queued";
import { notifyDeliveryProblem } from "@/components/content-marking/marking-hold";
import { holdCode } from "@/lib/content-marking/hold";
import { useGeneratedTextRecovery } from "@/lib/generation-queue/use-text-recovery";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, Sparkles, Wand2, Download, Share2, Maximize2 } from "lucide-react";
import { toast } from "sonner";
import { getProductPrices } from "@/lib/pricing/products.functions";
import { imageRequestId, finishImageRequest, hasImageRequest } from "@/lib/image-request-identity";

import { SiteLayout } from "@/components/site/SiteLayout";
import { PageHeader } from "@/components/site/PageHeader";
import { CardPreview } from "@/components/greeting-card/CardPreview";
import { TextStylePanel } from "@/components/greeting-card/TextStylePanel";
import { MobileTextWorkspace } from "@/components/greeting-card/MobileTextWorkspace";
import { VoiceInputButton } from "@/components/greeting-card/VoiceInputButton";
import { GreetingKeywordsPanel } from "@/components/greeting-card/GreetingKeywordsPanel";
import { CardFileShareDialog } from "@/components/greeting-card/CardFileShareDialog";
import { CardMusicPanel } from "@/components/greeting-card/CardMusicPanel";
import { VariantViewer } from "@/components/greeting-card/VariantViewer";
import { useI18n } from "@/lib/i18n";
import { applyTextAssist, textAssistState, useAssistEditor } from "@/lib/support/assist";
import { useAuth } from "@/lib/auth/AuthContext";
import { useAiPreviewMarks } from "@/hooks/use-ai-preview-marks";
import {
  composeGreetingFromKeywords,
  generateCardImage,
  getOwnCard,
  listCardVariants,
  selectCardVariant,
  markCardDelivered,
  saveCardProject,
  saveCardDetails,
  storeFinalCardImage,
} from "@/lib/greeting-card/cards.functions";
import {
  buyCardAttemptPack,
  findInterruptedPaidCardSession,
  getAttemptsForCard,
  getCardAttempts,
  getCardSessionStatus,
  getOpenPaidCardSession,
  getPendingCardGeneration,
  startFreeFirstCard,
  releaseFreeFirstCard,
} from "@/lib/greeting-card/attempts.functions";
import { withAuthRetry } from "@/lib/auth/resume-retry";
import { getFirstFreeStatus } from "@/lib/entitlements/first-free.functions";
import { getFirstFreeCaptcha } from "@/lib/entitlements/protection.functions";
import { FirstFreeCaptcha } from "@/components/greeting-card/FirstFreeCaptcha";
import { firstFreeErrorKey } from "@/lib/entitlements/first-free";
import {
  attemptState,
  spentCredits,
  type CardAttemptState,
} from "@/lib/greeting-card/attempts";
import {
  adoptCardSession,
  currentCardSession,
  isEditorPageReload,
  resetCardSession,
} from "@/lib/greeting-card/card-session";

import { useCreditBalance, useRefreshCreditBalance } from "@/lib/credits/useCreditBalance";
import {
  DEFAULT_TEXT_DESIGN,
  normalizeTextDesign,
  type CardTextDesign,
  type GreetingMode,
} from "@/lib/greeting-card/types";
import { composeFinalCard, downloadFinalCard } from "@/lib/greeting-card/compose";
import { keepFinalOnDownload, uploadFinalCardImage } from "@/lib/greeting-card/save-final";
import { getCardDelivery, requestCardMp4, markCardMp4Delivered, reserveCardPng } from "@/lib/music/card-delivery.functions";
import { verifiedMp4File, downloadDeliveryFile } from "@/lib/music/delivery-file";
import { cardDeliveryErrorText, cardDeliveryText, cardMp4StatusText } from "@/lib/music/card-delivery-copy";
import { Button } from "@/components/ui/button";

type Stage = "edit" | "preview" | "design" | "done";

interface CreateCardSearch {
  prompt?: string;
  text?: string;
  keywords?: string;
  cardId?: string;
  /** "1" deliberately starts a brand new, independent card order. */
  fresh?: string;
  packageKey?: string;
}

export const Route = createFileRoute("/create-card")({
  validateSearch: (search: Record<string, unknown>): CreateCardSearch => {
    const out: CreateCardSearch = {};
    if (typeof search.prompt === "string") out.prompt = search.prompt;
    if (typeof search.text === "string") out.text = search.text.slice(0, 2000);
    if (typeof search.keywords === "string") out.keywords = search.keywords.slice(0, 500);
    if (typeof search.cardId === "string") out.cardId = search.cardId.slice(0, 60);
    if (search.fresh === "1") out.fresh = "1";
    if (typeof search.packageKey === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(search.packageKey)) out.packageKey = search.packageKey;
    return out;
  },

  head: () => ({
    meta: [
      { title: "Create a greeting card — Project Joy" },
      {
        name: "description",
        content:
          "Describe the artwork, write or compose the greeting, style the text and keep your finished greeting card in your Project Joy account.",
      },
      { property: "og:title", content: "Create a greeting card — Project Joy" },
      {
        property: "og:description",
        content: "Design a personal greeting card and save it to your Project Joy account.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: CreateCardPage,
});

const VARIANT_ERR: Record<string, { msg: string; retry: string }> = {
  ru: { msg: "Не удалось загрузить изображение этого варианта.", retry: "Загрузить снова" },
  uk: { msg: "Не вдалося завантажити зображення цього варіанта.", retry: "Завантажити знову" },
  en: { msg: "This variant's image could not be loaded.", retry: "Load again" },
  de: { msg: "Das Bild dieser Variante konnte nicht geladen werden.", retry: "Erneut laden" },
  pl: { msg: "Nie udało się wczytać obrazu tego wariantu.", retry: "Wczytaj ponownie" },
  fr: { msg: "L'image de cette variante n'a pas pu être chargée.", retry: "Recharger" },
};
const DRAFT_COPY: Record<string, { saving: string; saved: string; error: string }> = {
  ru: { saving: "Сохранение черновика…", saved: "Черновик сохранён", error: "Не удалось сохранить последние изменения" },
  uk: { saving: "Збереження чернетки…", saved: "Чернетку збережено", error: "Не вдалося зберегти останні зміни" },
  en: { saving: "Saving draft…", saved: "Draft saved", error: "Latest changes could not be saved" },
  de: { saving: "Entwurf wird gespeichert…", saved: "Entwurf gespeichert", error: "Letzte Änderungen konnten nicht gespeichert werden" },
  pl: { saving: "Zapisywanie szkicu…", saved: "Szkic zapisany", error: "Nie udało się zapisać ostatnich zmian" },
  fr: { saving: "Enregistrement du brouillon…", saved: "Brouillon enregistré", error: "Les dernières modifications n'ont pas pu être enregistrées" },
};

function CreateCardPage() {
  const { t, lang } = useI18n();
  const { user } = useAuth();
  const navigate = useNavigate();
  const search = Route.useSearch();

  const runGenerate = useServerFn(generateCardImage);
  const readPromptSettings = useServerFn(getCardPromptSettings);
  const promptLimits = useQuery({ queryKey: ['create-card-prompt-settings', user?.id], queryFn: () => readPromptSettings(), enabled: Boolean(user), retry: false });
  const runCompose = useServerFn(composeGreetingFromKeywords);
  const settleQueuedGeneration = useQueuedGeneration();
  const runSave = useServerFn(saveCardProject);
  const runSaveDraft = useServerFn(saveCardDetails);
  const runStoreFinal = useServerFn(storeFinalCardImage);
  /** Text + design of the last final picture stored for this card. */
  const storedFinalSig = useRef<string | null>(null);
  const finalSig = () => JSON.stringify([card?.id ?? null, greeting, design]);
  const runLoad = useServerFn(getOwnCard);
  const runAttempts = useServerFn(getCardAttempts);
  const runAttemptsForCard = useServerFn(getAttemptsForCard);
  const runVariants = useServerFn(listCardVariants);
  const runSelectVariant = useServerFn(selectCardVariant);
  /** Newest local selection time; older pending choices can never win. */
  const lastSelectionMs = useRef(0);
  function persistSelection(cardId: string) {
    if (!sessionKey) return;
    const at = Math.max(Date.now(), lastSelectionMs.current + 1);
    lastSelectionMs.current = at;
    void runSelectVariant({ data: { sessionKey, cardId, selectedAtMs: at } }).catch(() => undefined);
  }
  /** Cards whose saved greeting is loaded into (or was created by) this editor; only those autosave. */
  const hydrated = useRef(new Set<string>());
  function chooseVariant(v: { id: string; imageUrl: string }) {
    if (card?.id === v.id) return;
    saveDraftNow();
    hydrated.current.delete(v.id);
    appliedExistingId.current = null;
    setRestoreCardId(v.id);
    setStage("design");
    storedFinalSig.current = null;
    finishedSessionKey.current = ""; setShareReady(false); setDeliverySessionKey("");
    setImageFailed(null);
    setCard(v);
    persistSelection(v.id);
    void navigate({ to:"/create-card", search:{cardId:v.id}, replace:true });
  }

  const runBuyPack = useServerFn(buyCardAttemptPack);
  const pricesQuery = useQuery({ queryKey: ["product-prices"], queryFn: () => getProductPrices() });
  const ATTEMPT_PACK_CREDITS = pricesQuery.data?.create_card.attempt_pack_credits ?? 0;
  const ATTEMPTS_PER_PACK = pricesQuery.data?.create_card.attempts_per_pack ?? 0;
  const quote = { expectedPrice: ATTEMPT_PACK_CREDITS, expectedAttempts: ATTEMPTS_PER_PACK };
  /** The saved price changed after it was shown: show the new one and ask again. */
  function handlePriceChanged(res: { errorCode: string; price?: number }): boolean {
    if (res.errorCode !== "price_changed") return false;
    void pricesQuery.refetch();
    toast.error(t("pp_price_changed").replace("{price}", String(res.price ?? "")));
    return true;
  }
  const runPendingCard = useServerFn(getPendingCardGeneration);
  const recoveredRequest = useRef<Awaited<ReturnType<typeof runPendingCard>>>(null);
  const requestFallback = useRef<string | null>(null);
  const runOpenPaid = useServerFn(getOpenPaidCardSession);
  const runSessionStatus = useServerFn(getCardSessionStatus);
  const runFindInterrupted = useServerFn(findInterruptedPaidCardSession);
  const runDelivered = useServerFn(markCardDelivered);
  const runStartFree = useServerFn(startFreeFirstCard);
  const runReleaseFree = useServerFn(releaseFreeFirstCard);
  const fetchFirstFree = useServerFn(getFirstFreeStatus);
  const refreshCredits = useRefreshCreditBalance();
  const { total } = useCreditBalance();

  // The account-level first-free entitlement is the single source of truth.
  const {
    data: firstFree,
    refetch: refetchFirstFree,
  } = useQuery({
    queryKey: ["first-free-status"],
    queryFn: () => fetchFirstFree(),
    enabled: Boolean(user),
    staleTime: 0,
  });
  // Robot check for the free card: asked only while the Super Admin switch is on.
  const fetchFreeCaptcha = useServerFn(getFirstFreeCaptcha);
  const { data: freeCaptcha, refetch: refetchFreeCaptcha } = useQuery({
    queryKey: ["first-free-captcha", user?.id ?? null],
    queryFn: () => fetchFreeCaptcha(),
    enabled: Boolean(user) && Boolean(firstFree && !firstFree.used),
    staleTime: 60_000,
  });
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaRound, setCaptchaRound] = useState(0);
  const [captchaDown, setCaptchaDown] = useState(false);

  const [stage, setStage] = useState<Stage>("edit");
  const [photosSession, setPhotosSession] = useState("");
  const [photoState, setPhotoState] = useState({ ids: [] as string[], busy: false });
  const updatePhotos = useCallback((ids: string[], busy: boolean) => setPhotoState(prev => prev.busy === busy && prev.ids.join() === ids.join() ? prev : { ids, busy }), []);
  const [prompt, setPrompt] = useState(search.prompt ?? "");
  const [mode, setMode] = useState<GreetingMode>(search.keywords ? "keywords" : "manual");
  const [greeting, setGreeting] = useState(search.text ?? "");
  const [keywords, setKeywords] = useState(search.keywords ?? "");
  const [design, setDesign] = useState<CardTextDesign>({ ...DEFAULT_TEXT_DESIGN });
  const [title, setTitle] = useState("");
  const [shareReady, setShareReady] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  const [generating, setGenerating] = useState(false);
  const [composing, setComposing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [card, setCard] = useState<{ id: string; imageUrl: string } | null>(null);
  /** Every picture generated inside the current paid package, oldest first. */
  const [variants, setVariants] = useState<{ id: string; imageUrl: string }[]>([]);
  /** Index of the variant open in the full-size viewer, or null. */
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [sessionKey, setSessionKey] = useState("");
  const [deliverySessionKey, setDeliverySessionKey] = useState("");
  const loadDelivery = useServerFn(getCardDelivery);
  const requestMp4 = useServerFn(requestCardMp4);
  const deliverMp4 = useServerFn(markCardMp4Delivered);
  const reservePng = useServerFn(reserveCardPng);
  const [deliveryBusy, setDeliveryBusy] = useState(false);
  const deliveryFile = useRef<File | null>(null);
  const mp4DeliveryJob = useRef<string | null>(null);
  // Whether the preview carries the visible AI icon (nothing while AI content marking is off).
  const aiMarked = useAiPreviewMarks(card ? [{ product: "create_card", ref: `card:${card.id}` }] : []);
  const delivery = useQuery({ queryKey: ["card-delivery", deliverySessionKey, card?.id], enabled: Boolean(deliverySessionKey && card), retry: false, queryFn: () => {
    if (!card) throw new Error("card_not_found");
    return loadDelivery({ data: { sessionKey: deliverySessionKey, cardId: card.id } });
  }, refetchInterval: query => query.state.data?.jobId && ["queued", "submitting", "processing", "verifying"].includes(query.state.data.status) ? 5000 : false });
  const [attempts, setAttempts] = useState<CardAttemptState>(attemptState(0, 0));
  const [buying, setBuying] = useState(false);
  /** True while this card creation runs on the one-time free entitlement. */
  const [freeGrant, setFreeGrant] = useState(false);
  /** The unfinished card this workspace belongs to, restored after a refresh. */
  const [restoreCardId, setRestoreCardId] = useState<string | null>(null);
  /**
   * Candidates for a paid card start that a phone lock / crashed resume left
   * behind. Shown as an explicit choice — never adopted silently when the match
   * is ambiguous, and never fed from old cabinet drafts.
   */
  const [resumeCandidates, setResumeCandidates] = useState<
    { sessionKey: string; cardId: string | null; attempts: CardAttemptState }[]
  >([]);

  // Entering the editor from Studio, the cabinet or any other page always means
  // "create a new card". Only an explicit Continue (cardId) or a real browser
  // refresh of this page keeps working on the existing card order.
  const enteredFresh = useRef(false);
  /** Session of a card that was just saved, kept only to close it on delivery. */
  const finishedSessionKey = useRef("");
  /** Guards the paid start against a rapid double tap on touch devices. */
  const startingRef = useRef(false);

  /** Set once the session bootstrap has run — never during render. */
  const [recoveryError, setRecoveryError] = useState(false);
  const [recoveryTick, setRecoveryTick] = useState(0);
  const [restoring, setRestoring] = useState(true);
  const [cardLanguage, setCardLanguage] = useState(lang);
  const activeSession = useRef(sessionKey);
  activeSession.current = sessionKey;
  const allowanceSummary = attempts.allowed === 0
    ? (pricesQuery.isPending ? t("gc_loading") : t("gc_start_paid_note").replace("{n}",String(ATTEMPTS_PER_PACK)))
    : freeGrant && attempts.remaining === 0 ? t("gc_free_used_note") : cardAllowanceText(attempts.remaining,lang,attempts.used>0);
  const [booted, setBooted] = useState(false);

  // Session bootstrap runs after mount so that no browser-storage access can
  // throw during render and send the customer to the generic error page.
  useEffect(() => {
    if (!enteredFresh.current && !search.cardId && (search.fresh === "1" || !isEditorPageReload())) {
      enteredFresh.current = true;
      resetCardSession();
    }
    setBooted(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // "Create new card" from anywhere in Project Joy: a clean, independent order.
  useEffect(() => {
    if (search.fresh !== "1") return;
    startNewCard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search.fresh]);


  // Account-owned recovery is authoritative; browser storage is only a convenience.
  useEffect(() => {
    if (!user || !booted) return;
    let active = true;
    setRestoring(true); setRecoveryError(false); setPhotosSession("");
    void (async () => {
      if (search.cardId) {
        const restored = await withAuthRetry(() => runAttemptsForCard({ data: { cardId: search.cardId! } }));
        if (!restored.sessionKey) throw new Error("card_session_load_failed");
        const pending = await runPendingCard({ data:{ sessionKey:restored.sessionKey } });
        if (!active) return;
        recoveredRequest.current = pending; setPendingImageRequest(Boolean(pending));
        setSessionKey(adoptCardSession(restored.sessionKey)); setAttempts(restored.attempts); setFreeGrant(restored.freeGrant);
        setPhotosSession(restored.sessionKey); setRestoreCardId(search.cardId);
      } else {
        // An explicit package always wins. Otherwise find unused paid allowance on any device.
        const paid = search.packageKey ? null : await withAuthRetry(() => runOpenPaid({}));
        if (!active) return;
        let key = search.packageKey ?? paid?.sessionKey ?? currentCardSession();
        const status = await withAuthRetry(() => runSessionStatus({ data: { sessionKey: key } }));
        if (status.closed) key = resetCardSession(); // Closed history is never reopened.
        const state = await withAuthRetry(() => runAttempts({ data: { sessionKey: key } }));
        const pending = await runPendingCard({ data:{sessionKey:key} });
        if (!active) return;
        recoveredRequest.current = pending; setPendingImageRequest(Boolean(pending));
        if (pending && !state.cardId) { setPrompt(pending.input.prompt); setGreeting(pending.input.greetingText); setKeywords(pending.input.keywords.join(", ")); setMode(pending.input.greetingMode); }
        setSessionKey(adoptCardSession(key)); setAttempts(state); setFreeGrant(state.freeGrant); setPhotosSession(key);
        // A fresh-card request reuses allowance, not the previous card's editable text.
        if (!enteredFresh.current && !search.packageKey) setRestoreCardId(state.cardId);
      }
    })().catch(() => { if (active) setRecoveryError(true); })
      .finally(() => { if (active) setRestoring(false); });
    return () => { active = false; };
  }, [user, booted, search.cardId, search.packageKey, runAttemptsForCard, runOpenPaid, runSessionStatus, runAttempts, runPendingCard, recoveryTick]);

  // Restore all independently editable cards belonging to this purchased package.
  const [variantsTick, setVariantsTick] = useState(0);
  const restoreCardIdRef = useRef<string | null>(null);
  restoreCardIdRef.current = restoreCardId;
  useEffect(() => {
    if (!user || !sessionKey) return;
    let active = true;
    void withAuthRetry(() => runVariants({ data: { sessionKey } }))
      .then((rows) => {
        if (!active) return;
        const list = rows
          .filter((r): r is typeof r & { image_url: string } => Boolean(r.image_url))
          .map((r) => ({ id: r.id, imageUrl: r.image_url }));
        setVariants(list);
        // The saved selection wins; the newest variant is only a fallback.
        const saved = list.find((v) => v.id === restoreCardIdRef.current);
        if (saved) setCard((cur) => cur ?? saved);
      })
      .catch(() => { if (active) setRecoveryError(true); });
    return () => { active = false; };
  }, [user, sessionKey, runVariants, variantsTick]);
  /** The selected variant's picture always comes from the variant list by its ID. */
  const shownImageUrl = card ? (variants.find((v) => v.id === card.id)?.imageUrl ?? card.imageUrl) : null;
  const [imageFailed, setImageFailed] = useState<string | null>(null);

  // Automatic draft saving of the greeting and its design on the selected
  // variant. Saves are serialized so an older response never wins.
  const [draftState, setDraftState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const draftQueue = useRef<Promise<void>>(Promise.resolve());
  const draftSaved = useRef<string | null>(null);
  const draftSeq = useRef(0);
  const draftPayload = useRef<(() => { sig: string; data: Parameters<typeof runSaveDraft>[0]["data"] } | null) | null>(null);
  draftPayload.current = () => {
    if (!card || !user || stage === "done" || !hydrated.current.has(card.id) || appliedExistingId.current !== card.id || restoring || recoveryError) return null;
    const data = { cardId: card.id, greetingText: greeting, greetingMode: mode, keywords: keywordList, prompt, textDesign: design, title, language: cardLanguage, finalize: false };
    return { sig: JSON.stringify(data), data };
  };
  function saveDraftNow() {
    const payload = draftPayload.current?.();
    if (!payload || payload.sig === draftSaved.current) return;
    const seq = ++draftSeq.current;
    setDraftState("saving");
    draftQueue.current = draftQueue.current
      .catch(() => undefined)
      .then(() => runSaveDraft({ data: payload.data }))
      .then(() => { draftSaved.current = payload.sig; if (seq === draftSeq.current) setDraftState("saved"); })
      .catch(() => { if (seq === draftSeq.current) setDraftState("error"); });
  }
  /** Re-opening a saved postcard restores the whole project, not just the picture. */
  const openCardId = restoreCardId;
  const { data: existing, isPending: cardLoading, isFetching: cardFetching, isError: cardLoadError, refetch: retryCardLoad } = useQuery({
    queryKey: ["own-card", openCardId],
    queryFn: async () => { await draftQueue.current.catch(() => undefined); return runLoad({ data: { cardId: openCardId! } }); },
    enabled: Boolean(openCardId),
  });

  // Applied once per opened card: a background refetch must never pull the
  // editor back from a variant the person has chosen since.
  const appliedExistingId = useRef<string | null>(null);
  useEffect(() => {
    if (cardFetching || !existing?.image_url || existing.id !== openCardId) return;
    if (appliedExistingId.current === existing.id) return;
    appliedExistingId.current = existing.id;
    hydrated.current.add(existing.id);
    setCard({ id: existing.id, imageUrl: existing.image_url });
    setVariants((list) =>
      list.some((v) => v.id === existing.id)
        ? list
        : [...list, { id: existing.id, imageUrl: existing.image_url! }],
    );
    setPrompt(existing.prompt ?? "");
    setGreeting(existing.greeting_text ?? "");
    setKeywords((existing.keywords ?? []).join(", "));
    setMode(existing.greeting_mode === "keywords" ? "keywords" : "manual");
    setDesign(normalizeTextDesign(existing.text_design));
    setTitle(existing.title ?? "");
    setDeliverySessionKey(existing.attempt_session_key ?? "");
    setCardLanguage(existing.language as typeof lang);
    setStage("design");
  }, [existing, openCardId, cardFetching]);

  useEffect(() => {
    if (!card || !user) return;
    const timer = window.setTimeout(saveDraftNow, 1500);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card?.id, greeting, design, prompt, keywords, mode, title, cardLanguage, user]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      const payload = draftPayload.current?.();
      if (payload && payload.sig !== draftSaved.current) { saveDraftNow(); e.preventDefault(); }
    };
    window.addEventListener("beforeunload", warn);
    return () => { window.removeEventListener("beforeunload", warn); saveDraftNow(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Joint assistance: a change the customer allowed a support specialist to propose lands in
  // this editor's own state, so it is shown at once and stored by the saving above.
  // Each selected card has its own saved text and design; switching never copies them.
  const assistIds = card && user && stage !== "done" && hydrated.current.has(card.id)
    ? Array.from(new Set([card.id, ...variants.map((v) => v.id)])) : null;
  useAssistEditor("create_card", assistIds, {
    read: () => ({ ...textAssistState(greeting, design), ...(card ? { variant: card.id } : {}) }),
    apply: (field, value) => {
      if (field === "variant") {
        // Only an artwork variant this card already has; nothing is generated.
        const chosen = variants.find((v) => v.id === value);
        if (!chosen) return false;
        chooseVariant(chosen);
        return true;
      }
      return applyTextAssist(field, value, 4000, { text: setGreeting, design: (patch) => setDesign((d) => ({ ...d, ...patch })) });
    },
  });

  /** A blank card workspace retains paid allowance; the free entitlement uses a separate package. */
  function startNewCard(forceFree = false) {
    appliedExistingId.current = null;
    lastSelectionMs.current = 0;
    setCard(null);
    setVariants([]);
    setVariantsTick(n => n + 1);
    setRestoreCardId(null);
    setShareReady(false);
    setShareOpen(false);
    setPrompt("");
    setGreeting("");
    setKeywords("");
    setTitle("");
    setMode("manual");
    setDesign({ ...DEFAULT_TEXT_DESIGN });
    finishedSessionKey.current = "";
    setPhotoState({ ids: [], busy: false });
    setDeliverySessionKey("");
    setCardLanguage(lang);
    if (sessionKey && !freeGrant && !forceFree) { setPhotosSession(sessionKey); }
    else { const key = resetCardSession(); setSessionKey(key); setPhotosSession(""); setAttempts(attemptState(0, 0)); }
    setFreeGrant(false);
    setStage("edit");
    enteredFresh.current = true;
    void navigate({ to: "/create-card", search: { packageKey: sessionKey && !freeGrant && !forceFree ? sessionKey : currentCardSession() }, replace: true });
  }


  const keywordList = useMemo(
    () => keywords.split(",").map((k: string) => k.trim()).filter(Boolean),
    [keywords],
  );

  const [pendingImageRequest, setPendingImageRequest] = useState(false);
  useEffect(() => {
    try { setPendingImageRequest(Boolean(recoveredRequest.current) || (Boolean(sessionKey) && hasImageRequest("create_card", sessionKey))); }
    catch { setPendingImageRequest(false); }
  }, [sessionKey]);
  const imageRequestBusy = useRef(false);
  const generationCanReleaseFree = useRef(false);
  const allowancePoll = useQuery({ queryKey: ["card-allowance", user?.id, sessionKey],
    queryFn: () => runAttempts({ data: { sessionKey } }), enabled: Boolean(user && sessionKey && !restoring),
    refetchInterval: generating || pendingImageRequest ? 1500 : false, retry: false });
  useEffect(() => { if (allowancePoll.data) setAttempts(allowancePoll.data); }, [allowancePoll.data]);


  async function handleGenerate(): Promise<boolean> {
    if (imageRequestBusy.current) return false;
    if (!user) {
      navigate({ to: "/login" });
      return false;
    }
    if (restoring || recoveryError || cardLoadError || (openCardId && !existing && !hydrated.current.has(openCardId)) || !sessionKey || photosSession !== sessionKey) { toast.error(independentCardText("restore", lang)); return false; }
    if (!recoveredRequest.current && photoState.busy) { toast.error(independentCardText("photoBlocked", lang)); return false; }
    if (!recoveredRequest.current && prompt.trim().length < 3) {
      toast.error(t("gc_err_prompt"));
      return false;
    }
    if (!recoveredRequest.current && (!promptLimits.data || promptLimits.isError)) { toast.error(cardPromptText('card_prompt_settings_unavailable',lang)); void promptLimits.refetch(); return false; }
    if (!recoveredRequest.current && prompt.length > promptLimits.data!.customerMax) { toast.error(cardPromptText('card_description_too_long',lang)); return false; }
    const selectionAtStart = lastSelectionMs.current;
    const generationSession = sessionKey;
    imageRequestBusy.current = true;
    generationCanReleaseFree.current = false;
    setGenerating(true);
    try {
      let requestId = recoveredRequest.current?.requestId ?? requestFallback.current;
      if (!requestId) { try { requestId = imageRequestId("create_card",sessionKey); } catch { requestId = crypto.randomUUID(); } }
      requestFallback.current = requestId;
      setPendingImageRequest(true);
      const request = {
        data: {
          prompt: recoveredRequest.current?.input.prompt ?? prompt.trim(),
          photoIds: recoveredRequest.current?.input.photoIds ?? photoState.ids,
          requestId,
          keywords: recoveredRequest.current?.input.keywords ?? keywordList,
          greetingText: recoveredRequest.current?.input.greetingText ?? greeting,
          greetingMode: recoveredRequest.current?.input.greetingMode ?? mode,
          language: recoveredRequest.current?.input.language ?? cardLanguage,
          sessionKey,
          // The current card is replaced only after the new one succeeded.
          replaceCardId: card?.id ?? "",
        },
      };
      // When every generator is busy the paid attempt waits in the queue; the
      // same request id then returns the stored picture, never a second one.
      const res = await settleQueuedGeneration(await runGenerate(request), () => runGenerate(request));
      try { finishImageRequest("create_card", sessionKey, res.ok ? undefined : res.errorCode); } catch { /* Account-owned request is authoritative. */ }
      const held = !res.ok && ["generation_pending","generation_queued","generation_uncertain","attempt_reservation_failed","request_conflict"].includes(res.errorCode);
      if (!held) { requestFallback.current = null; recoveredRequest.current = null; }
      setPendingImageRequest(held);
      generationCanReleaseFree.current = !res.ok && !["generation_pending", "generation_queued", "generation_uncertain", "attempt_reservation_failed", "request_conflict"].includes(res.errorCode);
      void runAttempts({ data: { sessionKey } }).then(state => { if (activeSession.current === generationSession) setAttempts(state); }).catch(() => { if (activeSession.current === generationSession) setRecoveryError(true); });
      if (!res.ok) {
        if (res.errorCode === "attempt_limit") {
          toast.error(t("gc_attempts_none"));
          setAttempts((a) => ({ ...a, used: a.allowed, remaining: 0 }));
          return false;
        }
        if (isCardPromptError(res.errorCode)) { toast.error(cardPromptText(res.errorCode,lang)); } else if(res.errorCode.startsWith('photo_')) {
          toast.error(photoCopy(res.errorCode==='photo_model_unavailable' ? 'unavailable' : res.errorCode==='photo_limits' ? 'limitError' : res.errorCode==='photo_no_faces' ? 'noFaces' : 'unknown',lang));
        } else toast.error(res.errorCode === "generation_uncertain" ? independentCardText("uncertain",lang) : t("gc_err_generate"));
        return false;
      }
      if (activeSession.current !== generationSession || lastSelectionMs.current !== selectionAtStart) return true;
      hydrated.current.add(res.cardId);
      appliedExistingId.current = res.cardId;
      setDesign({ ...DEFAULT_TEXT_DESIGN }); setTitle("");
      setRestoreCardId(res.cardId);
      setDeliverySessionKey(`card:${res.cardId}`);
      setCard({ id: res.cardId, imageUrl: res.imageUrl });
      persistSelection(res.cardId);
      setPrompt(request.data.prompt); setGreeting(request.data.greetingText); setKeywords(request.data.keywords.join(", ")); setMode(request.data.greetingMode);
      setCardLanguage(["en","ru","uk","pl","de","fr"].includes(request.data.language) ? request.data.language as typeof lang : lang);
      void navigate({ to:"/create-card", search:{cardId:res.cardId}, replace:true });
      setVariants((list) =>
        list.some((v) => v.id === res.cardId)
          ? list
          : [...list, { id: res.cardId, imageUrl: res.imageUrl }],
      );
      setShareReady(false);
      // Use the server count: a replay of this same stored image must not increment the display again.

      setStage("preview");
      return true;
    } catch (err) {
      toast.error(err instanceof Error && isCardPromptError(err.message) ? cardPromptText(err.message, lang) : t("gc_err_generate"));
      return false;
    } finally {
      imageRequestBusy.current = false;
      setGenerating(false);
    }
  }

  /**
   * First free Greeting Card of a new account: the backend entitlement is
   * claimed atomically, one single generation runs and no credits are touched.
   * A technical failure gives the free right straight back.
   */
  async function handleStartFreeCard() {
    if (!user) {
      navigate({ to: "/login" });
      return;
    }
    if (prompt.trim().length < 3) {
      toast.error(t("gc_err_prompt"));
      return;
    }
    if (!promptLimits.data || promptLimits.isError) { toast.error(cardPromptText('card_prompt_settings_unavailable',lang)); void promptLimits.refetch(); return; }
    if (prompt.length > promptLimits.data.customerMax) { toast.error(cardPromptText('card_description_too_long',lang)); return; }
    if (!sessionKey || startingRef.current || restoring || recoveryError) return;
    if (freeCaptcha?.required && !captchaToken) {
      toast.error(t(freeCaptcha.siteKey ? "ff_err_captcha_required" : "ff_err_captcha"));
      return;
    }
    startingRef.current = true;
    setBuying(true);
    try {
      const res = await runStartFree({ data: { sessionKey, language: lang, ...(captchaToken ? { captchaToken } : {}) } });
      // A token is valid for one request only, whatever the answer.
      setCaptchaToken(null);
      setCaptchaRound((n) => n + 1);
      if (!res.ok) {
        if (res.errorCode.startsWith("captcha_")) void refetchFreeCaptcha();
        toast.error(
          t(firstFreeErrorKey(res.errorCode)),
        );
        void refetchFirstFree();
        return;
      }
      setFreeGrant(true);
      setAttempts(res.attempts);
      const ok = await handleGenerate();
      if (!ok && generationCanReleaseFree.current) {
        // Unknown acceptance keeps both the reservation and the free entitlement held.
        try {
          const release = await runReleaseFree({ data: { sessionKey } });
          if (release.released) {
            setFreeGrant(false);
            setAttempts(attemptState(0, 0));
          }
        } catch {
          /* the entitlement is restored on the next attempt */
        }
      }
      void refetchFirstFree();
    } catch {
      toast.error(t("gc_err_generate"));
    } finally {
      setBuying(false);
      startingRef.current = false;
    }
  }

  /** Buys the currently configured package, with a durable predecessor-count fence. */
  async function handleBuyPack() {
    if (!sessionKey || restoring || recoveryError || buying || !ATTEMPT_PACK_CREDITS || !ATTEMPTS_PER_PACK) return;
    if (freeGrant) { startNewCard(); return; }
    if (pendingImageRequest) { await handleGenerate(); return; }
    setBuying(true);
    try {
      const res = await runBuyPack({ data: { sessionKey, expectedPacks: attempts.packs, ...quote } });
      if (!res.ok) {
        if (handlePriceChanged(res)) return;
        if (["other_package_available","generation_pending","generation_uncertain"].includes(res.errorCode) && res.sessionKey) { void navigate({to:"/create-card",search:{packageKey:res.sessionKey},replace:true}); return; }
        if (res.errorCode === "purchase_state_changed") { setRecoveryError(true); return; }
        toast.error(t("gc_attempts_no_credits"));
        return;
      }
      setAttempts(res.attempts);
      refreshCredits(res.balance);
      toast.success(t("gc_attempts_bought").replace("{n}", String(ATTEMPTS_PER_PACK)));
    } catch {
      toast.error(t("gc_attempts_no_credits"));
    } finally {
      setBuying(false);
    }
  }

  /** Purchase the configured package and start its first independent card. */
  async function handleStartPaidCard(options?: { skipResumeCheck?: boolean }) {
    if (!user) {
      navigate({ to: "/login" });
      return;
    }
    if (prompt.trim().length < 3) {
      toast.error(t("gc_err_prompt"));
      return;
    }
    if (!promptLimits.data || promptLimits.isError) { toast.error(cardPromptText('card_prompt_settings_unavailable',lang)); void promptLimits.refetch(); return; }
    if (prompt.length > promptLimits.data.customerMax) { toast.error(cardPromptText('card_description_too_long',lang)); return; }
    if (!sessionKey || startingRef.current || restoring || recoveryError) return;
    if (pendingImageRequest) { await handleGenerate(); return; }
    startingRef.current = true;
    setBuying(true);
    try {
      // Never charge a second package for a start that was only interrupted:
      // an unused paid package of this account is offered for continuation
      // first. The check itself tolerates a token that is still restoring.
      if (!options?.skipResumeCheck && attempts.packs === 0) {
        try {
          const found = await withAuthRetry(() => runFindInterrupted({}));
          const other = found.candidates.filter((c) => c.sessionKey !== sessionKey);
          if (other.length > 0) {
            setResumeCandidates(other);
            return;
          }
        } catch {
          setRecoveryError(true); return;
        }
      }

      const res = await withAuthRetry(() =>
        runBuyPack({ data: { sessionKey, firstPackOnly: true, expectedPacks: attempts.packs, ...quote } }),
      );
      if (!res.ok) {
        if (handlePriceChanged(res)) return;
        if (["other_package_available","generation_pending","generation_uncertain"].includes(res.errorCode) && res.sessionKey) { void navigate({to:"/create-card",search:{packageKey:res.sessionKey},replace:true}); return; }
        if (res.errorCode === "purchase_state_changed") { setRecoveryError(true); return; }
        toast.error(t("gc_attempts_no_credits"));
        return;
      }
      setAttempts(res.attempts);
      refreshCredits(res.balance);
      // The paid package immediately produces the first picture; a technical
      // failure keeps the package, because only a real picture uses an attempt.
      await handleGenerate();
    } catch {
      toast.error(t("gc_attempts_no_credits"));
    } finally {
      setBuying(false);
      startingRef.current = false;
    }
  }

  /** Explicit "Continue recent card": adopts the chosen interrupted package. */
  function resumeInterrupted(candidate: {
    sessionKey: string;
    cardId: string | null;
    attempts: CardAttemptState;
  }) {
    setResumeCandidates([]);
    setSessionKey(adoptCardSession(candidate.sessionKey));
    setAttempts(candidate.attempts);
    setRestoreCardId(null); setPhotosSession("");
    void navigate({to:"/create-card",search:{packageKey:candidate.sessionKey},replace:true});
  }



  /** Download or send finishes only this card; the purchased package remains available. */
  async function finishDelivery(channel: string) {
    if (!card) return;
    if (mp4DeliveryJob.current) {
      try {
        await deliverMp4({ data: { cardId: card.id, sessionKey: finishedSessionKey.current || deliverySessionKey, jobId: mp4DeliveryJob.current, channel: channel === "share" ? "share" : "download" } });
        mp4DeliveryJob.current = null;
        deliveryFile.current = null;
        startNewCard();
        toast.success(t("gc_delivered_toast"));
      } catch { toast.error(t("gc_err_save")); }
      return;
    }
    // The finished card with its greeting is kept for the 7-day keep period;
    // skipped when this exact text and design were already stored.
    if (storedFinalSig.current !== finalSig()) {
      await keepFinalOnDownload(runStoreFinal, card.id, shownImageUrl ?? card.imageUrl, greeting, design);
    }
    try {
      await runDelivered({
        data: { cardId: card.id, channel, sessionKey: finishedSessionKey.current || deliverySessionKey },
      });
    } catch { toast.error(t("gc_err_save")); return; }
    startNewCard();
    toast.success(t("gc_delivered_toast"));

  }

  async function prepareDelivery(): Promise<File | null> {
    if (!card) return null;
    mp4DeliveryJob.current = null;
    const state = await loadDelivery({ data: { sessionKey: finishedSessionKey.current || deliverySessionKey, cardId: card.id } });
    if (state.video) {
      // No video file yet, or the last one definitely failed: prepare it from the current card.
      if (!state.jobId || state.status === "failed") {
        await uploadFinalCardImage(runStoreFinal, card.id, shownImageUrl ?? card.imageUrl, greeting, design);
        storedFinalSig.current = finalSig();
        await requestMp4({ data: { sessionKey: finishedSessionKey.current || deliverySessionKey, cardId: card.id } });
        await delivery.refetch();
        toast.info(cardDeliveryText(lang, "started") ?? "");
        return null;
      }
      if (!state.url) {
        await delivery.refetch();
        // The film is ready but its AI content marking is not: a clear message instead of a status line.
        if (state.hold) throw new Error(holdCode(state.hold));
        toast.info(cardMp4StatusText(lang, state.status));
        return null;
      }
      const file = await verifiedMp4File(state.url, card.id, state.sha256, state.sizeBytes);
      mp4DeliveryJob.current = state.jobId;
      return file;
    }
    let url = state.url;
    if (!url) {
      if (state.hold) throw new Error(holdCode(state.hold));
      if (state.reserved) throw new Error("final_delivery_locked");
      await uploadFinalCardImage(runStoreFinal, card.id, shownImageUrl ?? card.imageUrl, greeting, design);
      storedFinalSig.current = finalSig();
      url = (await reservePng({ data: { sessionKey: finishedSessionKey.current || deliverySessionKey, cardId: card.id } })).url;
    }
    const response = await fetch(url);
    if (!response.ok) throw new Error("card_download_failed");
    const blob = await response.blob();
    if (!blob.size) throw new Error("card_download_empty");
    return new File([blob], `project-joy-${card.id}.png`, { type: "image/png" });
  }

  /** One stored MP4 with music, or the existing PNG without music. */
  async function handleDownloadAndFinish() {
    if (!card || deliveryBusy) return;
    setDeliveryBusy(true);
    try {
      const file = await prepareDelivery();
      if (!file) return;
      downloadDeliveryFile(file);
      await finishDelivery("download");
    } catch (error) {
      const known = cardDeliveryErrorText(lang, error);
      if (known) toast.error(known);
      else notifyDeliveryProblem(error, t, "gc_err_save", () => void handleDownloadAndFinish());
    } finally { setDeliveryBusy(false); }
  }

  // A greeting text that was finished in the background while this order was
  // closed comes back once; text already in the editor is never replaced.
  const greetingNow = useRef(greeting);
  greetingNow.current = greeting;
  const greetingTextShown = useGeneratedTextRecovery({
    functionIds: ["greeting_cards.greeting_text"],
    subject: sessionKey || null,
    ready: Boolean(user && booted && sessionKey && stage !== "done" && (!search.cardId || card)),
    current: () => greetingNow.current,
    apply: (text) => setGreeting(text),
  });

  async function handleCompose() {
    if (keywordList.length === 0) {
      toast.error(t("gc_err_keywords"));
      return;
    }
    setComposing(true);
    try {
      const request = { data: { keywords: keywordList, language: lang, orderRef: sessionKey, attemptId: crypto.randomUUID() } };
      const res = await settleQueuedGeneration(await runCompose(request), () => runCompose(request));
      if (!res.ok) {
        toast.error(t("gc_err_compose"));
        return;
      }
      setGreeting(res.text);
      greetingTextShown(res.jobId);
    } catch {
      toast.error(t("gc_err_compose"));
    } finally {
      setComposing(false);
    }
  }

  /** Confirmed replacement: the old card leaves the account for good. */
  async function handleConfirmReplace() {
    if (!card) return;
    setConfirmReplace(false);
    // The current card stays available until a new generation succeeds.
    setStage("edit"); // back to the editor with every field still filled in
  }

  /** Saves the picture and the editable project; true when saved. */
  async function persist(finalize: boolean): Promise<boolean> {
    if (!card || appliedExistingId.current !== card.id || recoveryError || restoring || !deliverySessionKey) return false;
    setSaving(true);
    try {
      let finalPath: string | null = null;
      if (user) {
        try {
          finalPath = await uploadFinalCardImage(runStoreFinal, card.id, shownImageUrl ?? card.imageUrl, greeting, design);
          storedFinalSig.current = finalSig();
        } catch {
          // The editable project is still saved; the picture can be re-rendered later.
        }
      }
      const res = await runSave({
        data: {
          cardId: card.id,
          title,
          language: cardLanguage,
          greetingText: greeting,
          greetingMode: mode,
          keywords: keywordList,
          prompt,
          textDesign: design,
          finalStoragePath: finalPath,
          enableShare: false,
        },
      });
      if (finalize) {
        setStage("done");
        // The card is finished: its editing session stops being the active one,
        // so a later entry always opens a clean new card. Nothing is deleted.
        finishedSessionKey.current = deliverySessionKey;
        toast.success(t("gc_saved_toast"));
      }
      void res;
      setShareReady(true);
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("gc_err_save"));
      return false;
    } finally {
      setSaving(false);
    }
  }

  /** Sharing saves first when the postcard is not stored yet. */
  async function handleShare() {
    if (deliveryBusy) return;
    const ok = shareReady || (await persist(false));
    if (!ok) return;
    setDeliveryBusy(true);
    try {
      const file = await prepareDelivery();
      if (!file) return;
      deliveryFile.current = file;
      setShareOpen(true);
    } catch (error) { const known = cardDeliveryErrorText(lang, error); if (known) toast.error(known); else notifyDeliveryProblem(error, t, "gc_err_save"); }
    finally { setDeliveryBusy(false); }
  }

  return (
    <SiteLayout>
      <PageHeader title={t("gc_page_title")} subtitle={t("gc_page_sub")} />
      <div className="mx-auto mb-5 w-full max-w-6xl px-5 lg:px-8">
        <div className="space-y-2 rounded-2xl border border-border bg-card p-4">
          <p role="status" className="text-sm font-medium">{restoring ? independentCardText("restore",lang) : allowanceSummary}</p>
          {recoveredRequest.current?.uncertain && <p role="status" className="text-sm">{independentCardText("uncertain",lang)}</p>}
          {(restoring || (openCardId && cardLoading)) && <p role="status" className="text-sm">{independentCardText("restore", lang)}</p>}
          {(recoveryError || cardLoadError || (openCardId && !cardLoading && (!existing || !existing.image_url))) && <div role="alert" className="space-y-2 text-sm">
            <p>{independentCardText("recoveryError", lang)}</p>
            <Button variant="outline" onClick={() => { setRecoveryTick(n => n + 1); void retryCardLoad(); }}>{independentCardText("retry", lang)}</Button>
          </div>}
          {firstFree && !firstFree.used && attempts.packs > 0 && <Button variant="outline" disabled={generating || pendingImageRequest || restoring || recoveryError} onClick={() => { saveDraftNow(); startNewCard(true); }}>{t("gc_free_first_btn")}</Button>}
          {card && <Button variant="outline" disabled={generating || pendingImageRequest || restoring || recoveryError} onClick={() => { saveDraftNow(); startNewCard(); }}>{t("gc_start_new")}</Button>}
        </div>
      </div>

      {resumeCandidates.length > 0 && (
        <div className="mx-auto mb-6 w-full max-w-6xl px-5 lg:px-8">
          <div className="space-y-3 rounded-2xl border border-primary/30 bg-primary/5 px-4 py-4">
            <p className="text-sm font-medium text-foreground">{t("gc_resume_title")}</p>
            <p className="text-xs text-muted-foreground">{t("gc_resume_note")}</p>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => resumeInterrupted(resumeCandidates[0]!)}
                className="rounded-full bg-primary px-5 py-2 text-sm font-medium text-primary-foreground"
              >
                {t("gc_resume_continue")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setResumeCandidates([]);
                  void handleStartPaidCard({ skipResumeCheck: true });
                }}
                className="rounded-full border border-border/60 px-5 py-2 text-sm text-foreground hover:bg-secondary"
              >
                {t("gc_resume_new")}
              </button>
            </div>
          </div>
        </div>
      )}

      <section className="mx-auto grid w-full max-w-6xl gap-8 px-5 pb-20 lg:grid-cols-[1fr_minmax(320px,460px)] lg:px-8">
        {/* Left: editor / styling */}
        <div className="space-y-6">
          {stage === "edit" || stage === "preview" ? (
            <div className="space-y-5 rounded-2xl border border-border/60 bg-card/70 p-5">
              <div>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="card-image-description" className="font-display text-lg font-semibold text-foreground">
                    {t("gc_prompt_label")}
                  </label>
                  <VoiceInputButton value={prompt} onChange={setPrompt} />
                </div>
                <textarea
                  id="card-image-description"
                  rows={6}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder={t("gc_prompt_ph")}
                  className="w-full resize-none rounded-2xl border border-border/60 bg-background px-4 py-3 text-base leading-relaxed outline-none focus:border-primary/60"
                />
                <p className="mt-1 text-xs text-muted-foreground">{t("gc_prompt_hint")}</p>
                {promptLimits.data && <p className="mt-1 text-xs text-muted-foreground" aria-live="polite">{prompt.length} / {promptLimits.data.customerMax}</p>}
                {promptLimits.data && prompt.length > promptLimits.data.customerMax && <p role="alert" className="mt-1 text-xs text-destructive">{cardPromptText('card_description_too_long',lang)}</p>}
              </div>

              {photosSession === sessionKey && <CardPhotosPanel key={`${user?.id ?? ""}:${sessionKey}`} sessionKey={sessionKey} cardId={card?.id} disabled={generating || pendingImageRequest} onChange={updatePhotos} />}

              <GreetingKeywordsPanel
                mode={mode}
                onModeChange={setMode}
                keywords={keywords}
                onKeywordsChange={setKeywords}
                composing={composing}
                onCompose={handleCompose}
              />


              <div>
                <label className="mb-1.5 block text-sm font-medium text-foreground">{t("gc_greeting_label")}</label>
                <textarea
                  rows={5}
                  value={greeting}
                  onChange={(e) => setGreeting(e.target.value)}
                  placeholder={t("gc_greeting_ph")}
                  className="w-full rounded-xl border border-border/60 bg-background px-3 py-2 text-sm outline-none focus:border-primary/60"
                />
                {mode === "manual" && <VoiceInputButton value={greeting} onChange={setGreeting} />}
                <p className="mt-1 text-xs text-muted-foreground">{t("gc_greeting_hint")}</p>
              </div>

              {stage === "edit" && (
                <div className="space-y-3">
                  <div className="space-y-1 rounded-2xl border border-border/60 bg-background/60 px-4 py-3">
                    <p className="text-sm font-medium text-foreground">
                      {t("credits_unified_balance").replace("{n}", new Intl.NumberFormat(lang).format(total))}
                    </p>
                    <p className="text-sm text-foreground">
                      {t("gc_spent_card").replace("{n}", String(spentCredits(attempts)))}
                    </p>
                    <p className="text-sm text-foreground">
                      {cardAllowanceText(attempts.remaining, lang, attempts.used > 0)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {t("gc_attempts_used")
                        .replace("{n}", String(attempts.used))
                        .replace("{total}", String(attempts.allowed))}
                    </p>
                  </div>
                  {(card || attempts.packs > 0) && (
                    <button
                      type="button"
                      onClick={() => startNewCard()}
                      className="w-full rounded-full border border-border/60 px-4 py-2 text-xs text-muted-foreground hover:bg-secondary"
                    >
                      {t("gc_start_new")}
                    </button>
                  )}

                  {attempts.remaining > 0 || pendingImageRequest ? (
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={handleGenerate}
                        disabled={generating || restoring || recoveryError || photoState.busy}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-medium text-primary-foreground shadow-sm transition hover:opacity-90 disabled:opacity-60 sm:w-auto"
                      >
                        {generating ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Sparkles className="h-4 w-4" />
                        )}
                        {generating
                          ? t("gc_generating")
                          : pendingImageRequest || attempts.used === 0
                            ? t("gc_generate_btn")
                            : t("gc_var_btn_another")}
                      </button>
                    </div>
                  ) : attempts.packs === 0 ? (

                    firstFree && !firstFree.used ? (
                    <div className="space-y-1">
                      {freeCaptcha?.required ? (
                        freeCaptcha.siteKey ? (
                          <>
                            <FirstFreeCaptcha
                              siteKey={freeCaptcha.siteKey}
                              lang={lang}
                              round={captchaRound}
                              label={t("ff_captcha_label")}
                              onToken={(token) => { setCaptchaToken(token); if (token) setCaptchaDown(false); }}
                              onUnavailable={() => setCaptchaDown(true)}
                            />
                            {captchaDown ? <p role="alert" className="text-xs text-destructive">{t("ff_err_captcha_unavailable")}</p> : null}
                          </>
                        ) : (
                          <p role="alert" className="text-xs text-destructive">{t("ff_err_captcha")}</p>
                        )
                      ) : null}
                      <button
                        type="button"
                        onClick={handleStartFreeCard}
                        disabled={buying || generating || Boolean(freeCaptcha?.required && !captchaToken)}
                        className="inline-flex items-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-medium text-primary-foreground shadow-sm transition hover:opacity-90 disabled:opacity-60"
                      >
                        {buying || generating ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Sparkles className="h-4 w-4" />
                        )}
                        {generating ? t("gc_generating") : t("gc_free_first_btn")}
                      </button>
                      <p className="text-xs text-muted-foreground">{t("gc_free_first_note")}</p>
                    </div>
                    ) : (
                    <div className="space-y-1">
                      <button
                        type="button"
                        onClick={() => void handleStartPaidCard()}
                        disabled={buying || generating || restoring || recoveryError || !ATTEMPT_PACK_CREDITS || !ATTEMPTS_PER_PACK}
                        className="inline-flex items-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-medium text-primary-foreground shadow-sm transition hover:opacity-90 disabled:opacity-60"
                      >
                        {buying || generating ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Sparkles className="h-4 w-4" />
                        )}
                        {generating
                          ? t("gc_generating")
                          : t("gc_start_paid_btn").replace("{credits}", String(ATTEMPT_PACK_CREDITS))}
                      </button>
                      <p className="text-xs text-muted-foreground">
                        {t("gc_start_paid_note").replace("{n}", String(ATTEMPTS_PER_PACK))}
                      </p>
                    </div>
                    )
                  ) : (

                    <div className="space-y-2">
                      <p className="rounded-2xl border border-border/60 bg-background/60 px-4 py-3 text-sm text-foreground">
                        {cardAllowanceText(0, lang)}
                      </p>
                      <button
                        type="button"
                        onClick={handleBuyPack}
                        disabled={buying}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-medium text-primary-foreground shadow-sm transition hover:opacity-90 disabled:opacity-60 sm:w-auto"
                      >
                        {buying ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Sparkles className="h-4 w-4" />
                        )}
                        {t("gc_attempts_buy")
                          .replace("{n}", String(ATTEMPTS_PER_PACK))
                          .replace("{credits}", String(ATTEMPT_PACK_CREDITS))}
                      </button>
                    </div>
                  )}

                </div>
              )}
            </div>
          ) : null}

          {stage === "design" && (
            <div className="space-y-5 rounded-2xl border border-border/60 bg-card/70 p-5">
              <h2 className="font-display text-xl font-semibold text-foreground">{t("gc_style_title")}</h2>
              {photosSession === sessionKey && <CardPhotosPanel key={`${user?.id ?? ""}:${sessionKey}`} sessionKey={sessionKey} cardId={card?.id} disabled={generating || pendingImageRequest} onChange={updatePhotos} />}
              <div>
                <label className="mb-1.5 block text-sm font-medium text-foreground">{t("gc_title_label")}</label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={t("gc_title_ph")}
                  className="w-full rounded-xl border border-border/60 bg-background px-3 py-2 text-sm outline-none focus:border-primary/60"
                />
              </div>
              <GreetingKeywordsPanel
                mode={mode}
                onModeChange={setMode}
                keywords={keywords}
                onKeywordsChange={setKeywords}
                composing={composing}
                onCompose={handleCompose}
              />
              <textarea
                rows={4}
                value={greeting}
                onChange={(e) => setGreeting(e.target.value)}
                placeholder={t("gc_greeting_ph")}
                className="w-full rounded-xl border border-border/60 bg-background px-3 py-2 text-sm outline-none focus:border-primary/60"
              />
              {mode === "manual" && <VoiceInputButton value={greeting} onChange={setGreeting} />}
              <MobileTextWorkspace
                imageUrl={shownImageUrl}
                text={greeting}
                design={design}
                onChange={(patch) => setDesign((d) => ({ ...d, ...patch }))}
              />
              <div className="hidden sm:block">
                <TextStylePanel design={design} onChange={(patch) => setDesign((d) => ({ ...d, ...patch }))} />
              </div>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={handleShare}
                  disabled={saving}
                  className="inline-flex items-center gap-2 rounded-full border border-border/60 px-6 py-3 text-sm hover:bg-secondary disabled:opacity-60"
                >
                  <Share2 className="h-4 w-4" />
                  {t("gc_share")}
                </button>
                <button
                  type="button"
                  onClick={() => setStage("preview")}
                  className="rounded-full border border-border/60 px-6 py-3 text-sm hover:bg-secondary"
                >
                  {t("gc_back")}
                </button>
              </div>
            </div>
          )}

          {stage === "done" && (
            <div className="space-y-4 rounded-2xl border border-primary/30 bg-primary/5 p-6">
              <h2 className="font-display text-xl font-semibold text-foreground">{t("gc_done_title")}</h2>
              <p className="text-sm text-muted-foreground">{t("gc_done_sub")}</p>
              <p className="text-sm text-muted-foreground">{t("gc_saved_success")}</p>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={handleShare}
                  className="inline-flex items-center gap-2 rounded-full bg-primary px-6 py-3 text-sm font-medium text-primary-foreground"
                >
                  <Share2 className="h-4 w-4" />
                  {t("gc_share")}
                </button>
                <Link
                  to="/dashboard/cards"
                  className="rounded-full border border-border/60 px-6 py-3 text-sm hover:bg-secondary"
                >
                  {t("gc_open_account")}
                </Link>
                <button
                  type="button"
                  onClick={() => startNewCard()}
                  className="rounded-full border border-border/60 px-6 py-3 text-sm hover:bg-secondary"
                >
                  {t("gc_start_new")}
                </button>

              </div>
            </div>
          )}
          {card && (finishedSessionKey.current || deliverySessionKey) && <CardMusicPanel key={finishedSessionKey.current || deliverySessionKey} sessionKey={finishedSessionKey.current || deliverySessionKey} stopToken={`${stage}:${viewerIndex ?? "closed"}`} />}
        </div>

        {/* Right: live preview */}
        <aside className="lg:sticky lg:top-24 lg:self-start">
          <div className="rounded-3xl border border-border/60 bg-card/70 p-4">
            {generating ? (
              <div className="relative flex aspect-square w-full flex-col items-center justify-center gap-4 overflow-hidden rounded-2xl bg-warm-gradient text-muted-foreground">
                <div className="absolute inset-0 animate-pulse bg-gold-gradient/10" />
                <span className="relative grid h-16 w-16 place-items-center rounded-full bg-card/70 shadow-warm backdrop-blur">
                  <Loader2 className="h-7 w-7 animate-spin text-primary" />
                </span>
                <span className="relative text-sm font-medium tracking-wide">{t("gc_generating")}</span>
                <span className="relative flex gap-1.5">
                  {[0, 1, 2].map((i) => (
                    <span
                      key={i}
                      className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary/70"
                      style={{ animationDelay: `${i * 0.15}s` }}
                    />
                  ))}
                </span>
              </div>
            ) : (
              <div className="relative">
                <CardPreview
                  key={shownImageUrl ?? "none"}
                  imageUrl={shownImageUrl}
                  naturalAspect
                  text={greeting}
                  design={design}
                  alt={t("gc_preview_alt")}
                  aiMark={aiMarked("create_card", card ? `card:${card.id}` : null)}
                  onImageError={() => setImageFailed(card?.id ?? null)}
                />
                {card && imageFailed === card.id && (
                  <div role="alert" className="absolute inset-x-2 bottom-2 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-background/95 p-3 text-sm shadow-warm">
                    <span className="min-w-0">{VARIANT_ERR[lang]?.msg ?? VARIANT_ERR.en!.msg}</span>
                    <button type="button" className="shrink-0 rounded-full border border-border/60 px-3 py-1 text-xs hover:bg-secondary" onClick={() => { setImageFailed(null); setVariantsTick((n) => n + 1); }}>
                      {VARIANT_ERR[lang]?.retry ?? VARIANT_ERR.en!.retry}
                    </button>
                  </div>
                )}
                {draftState !== "idle" && card && (
                  <p role="status" className={`mt-2 text-xs ${draftState === "error" ? "text-destructive" : "text-muted-foreground"}`}>
                    {(DRAFT_COPY[lang] ?? DRAFT_COPY.en!)[draftState]}
                  </p>
                )}
                {card && (
                  <button
                    type="button"
                    aria-label={t("gc_var_label").replace("{n}", String(Math.max(1, variants.findIndex((v) => v.id === card.id) + 1)))}
                    onClick={() => {
                      const i = variants.findIndex((v) => v.id === card.id);
                      if (i >= 0) setViewerIndex(i);
                    }}
                    className="absolute right-2 top-2 grid h-10 w-10 place-items-center rounded-full bg-black/55 text-white shadow-warm transition hover:bg-black/70"
                  >
                    <Maximize2 className="h-5 w-5" />
                  </button>
                )}
              </div>
            )}
            {viewerIndex !== null && variants[viewerIndex] && (
              <VariantViewer
                variants={variants}
                index={viewerIndex}
                selectedId={card?.id ?? null}
                onIndex={setViewerIndex}
                onChoose={chooseVariant}
                onClose={() => setViewerIndex(null)}
              />
            )}

            {/* Choosing between the paid variants never generates or charges. */}
            {variants.length > 1 && (
              <div className="mt-4 space-y-2">
                <p className="text-xs text-muted-foreground">{t("gc_var_compare_hint")}</p>
                <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
                  {variants.map((v, i) => {
                    const active = card?.id === v.id;
                    return (
                      <div key={v.id} className="relative shrink-0">
                      <button
                        type="button"
                        onClick={() => chooseVariant(v)}
                        aria-pressed={active}
                        aria-label={t("gc_var_label").replace("{n}", String(i + 1))}
                        className={`shrink-0 overflow-hidden rounded-xl border-2 transition ${
                          active ? "border-primary shadow-warm" : "border-border/60 opacity-80"
                        }`}
                      >
                        <img
                          src={v.imageUrl}
                          crossOrigin="anonymous"
                          alt={t("gc_var_label").replace("{n}", String(i + 1))}
                          className="h-20 w-20 object-cover sm:h-24 sm:w-24"
                          draggable={false}
                        />
                        <span className="block bg-card/80 py-1 text-center text-[11px] text-foreground">
                          {t("gc_var_label").replace("{n}", String(i + 1))}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewerIndex(i)}
                        aria-label={`${t("gc_var_label").replace("{n}", String(i + 1))} ⤢`}
                        className="absolute right-1 top-1 grid h-8 w-8 place-items-center rounded-full bg-black/55 text-white"
                      >
                        <Maximize2 className="h-4 w-4" />
                      </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}



            {stage === "preview" && card && (
              <div className="mt-4 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => setStage("design")}
                  className="flex-1 rounded-full bg-primary px-5 py-3 text-sm font-medium text-primary-foreground"
                >
                  {t("gc_use_card")}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReplace(true)}
                  className="flex-1 rounded-full border border-border/60 px-5 py-3 text-sm hover:bg-secondary"
                >
                  {t("gc_create_another")}
                </button>
              </div>
            )}

            {(stage === "design" || stage === "done") && card && (
              <div className="mt-4 space-y-2">
                <Button
                  type="button"
                  onClick={handleDownloadAndFinish}
                  disabled={deliveryBusy || saving || restoring || recoveryError || !deliverySessionKey || (openCardId !== null && (cardLoading || cardFetching))}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-border/60 px-5 py-3 text-sm hover:bg-secondary"
                >
                  <Download className="h-4 w-4" />
                  {deliveryBusy ? "…" : t("gc_download")}{delivery.data?.video ? " MP4" : ""}
                </Button>
                {delivery.data?.video && <p role="status" className="text-center text-xs text-muted-foreground">{cardMp4StatusText(lang, delivery.data.status)}{delivery.data.jobId && ["queued", "submitting", "processing", "verifying", "ready"].includes(delivery.data.status) ? ` ${cardDeliveryText(lang, "frozen") ?? ""}` : ""}</p>}
                <p className="text-center text-xs text-muted-foreground">{t("gc_delivery_hint")}</p>
              </div>
            )}
          </div>
        </aside>
      </section>

      {confirmReplace && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/70 p-5 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-border/60 bg-card p-6 shadow-xl">
            <h3 className="font-display text-lg font-semibold text-foreground">{t("gc_replace_title")}</h3>
            <p className="mt-2 text-sm text-muted-foreground">{t("gc_replace_desc")}</p>
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmReplace(false)}
                className="rounded-full border border-border/60 px-5 py-2.5 text-sm hover:bg-secondary"
              >
                {t("gc_cancel")}
              </button>
              <button
                type="button"
                onClick={handleConfirmReplace}
                className="rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground"
              >
                {t("gc_create_new")}
              </button>
            </div>
          </div>
        </div>
      )}

      {shareReady && card && (
        <CardFileShareDialog
          open={shareOpen}
          onClose={() => setShareOpen(false)}
          title={title || t("gc_shared_title")}
          mediaType={mp4DeliveryJob.current ? "video/mp4" : "image/png"}
          // The first successful file share is this order's single delivery.
          onShared={() => {
            void finishDelivery("share");
          }}
          prepareFile={async () => {
            if (!deliveryFile.current) throw new Error("card_delivery_file_missing");
            return deliveryFile.current;
          }}
          onDownload={() => {
            void handleDownloadAndFinish();
          }}
        />
      )}
    </SiteLayout>
  );
}