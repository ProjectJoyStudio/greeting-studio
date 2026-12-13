// The buyer's own greeting for the gift card: typed, dictated, or written from
// keywords by the same greeting writer Create Card and Live Cards use. Nothing
// is generated, recorded or accepted without the customer's own click, and
// nothing is charged. It is shown for a purchased gift only, and the keyword
// request is checked on the server against that gift's owner.
import { useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Check, Loader2, Trash2, Wand2 } from "lucide-react";

import { VoiceInputButton, finishActiveDictation } from "@/components/greeting-card/VoiceInputButton";
import { GIFT_GREETING_MAX, GIFT_KEYWORDS_MAX as KEYWORDS_MAX, type GiftGreetingMode } from "@/components/store/gift-card-draft";
import { giftFontFamily } from "@/lib/gift-cards/model";
import { useAuth } from "@/lib/auth/AuthContext";
import { useQueuedGeneration } from "@/lib/generation-queue/use-queued";
import { composeGiftGreetingFn } from "@/lib/gift-cards/gift-cards.functions";
import type { GreetingComposeError } from "@/lib/greeting-card/cards.functions";
import { CARD_FONTS } from "@/lib/greeting-card/types";
import { useI18n } from "@/lib/i18n";

const FIELD = "w-full rounded-xl border border-border/60 bg-background px-3 py-2 text-sm outline-hidden focus:border-primary/60";

// The same messages Live Cards shows for the shared greeting writer.
const errorKey = (reason: GreetingComposeError | undefined): string =>
  reason === "no_keywords" ? "lgt_keywords_required"
    : reason === "not_configured" || reason === "model_unavailable" || reason === "credits" ? "lgt_err_unavailable"
    : reason === "rate_limited" ? "lgt_err_busy"
    : reason === "network" ? "lgt_err_network"
    : reason === "rejected" ? "lgt_err_rejected"
    : reason === "empty_result" ? "lgt_err_empty"
    : "lgt_err_provider";

export function GiftGreetingEditor({ giftId, mode, onMode, draft, onDraft, keywords, onKeywords, font, onFont, cardFont, fit, saved, canRemove, onAccept, onRemove }: {
  /** The purchased gift this greeting is for. */
  giftId: string;
  mode: GiftGreetingMode;
  onMode: (mode: GiftGreetingMode) => void;
  draft: string;
  onDraft: (text: string) => void;
  keywords: string;
  onKeywords: (text: string) => void;
  /** The font of the buyer's own greeting; null = the one the card's greeting area has. */
  font: string | null;
  onFont: (font: string | null) => void;
  /** The font of the card's greeting area, shown as the first choice. */
  cardFont: string;
  /** The measured answer for the text in the field. */
  fit: "empty" | "checking" | "ok" | "too_long";
  /** The text in the field is the one already on the card. */
  saved: boolean;
  canRemove: boolean;
  onAccept: () => void;
  onRemove: () => void;
}) {
  const { t, lang } = useI18n();
  const { isAuthenticated } = useAuth();
  const compose = useServerFn(composeGiftGreetingFn);
  const settle = useQueuedGeneration();
  const [composing, setComposing] = useState(false);
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null);
  const busy = useRef(false);
  const keywordsRef = useRef(keywords);
  keywordsRef.current = keywords;
  // The one font library of the greeting cards (CARD_FONTS), already loaded by
  // the site; each choice is shown in its own letters with the buyer's words.
  const sample = (draft.trim().split("\n")[0] ?? "").slice(0, 22) || t("gift_card_greeting_font_sample");
  const fontChoices: { value: string | null; label: string; family: string }[] = [
    { value: null, label: t("gift_card_greeting_font_default"), family: giftFontFamily(cardFont) },
    ...CARD_FONTS.map((f) => ({ value: f.value, label: f.label, family: f.value })),
  ];

  // Runs only from the customer's click on the button below.
  async function create() {
    if (busy.current) return;
    // A phrase still being dictated goes into its field before it is read.
    finishActiveDictation();
    const list = keywordsRef.current.split(/[,;\n]+/).map((k) => k.trim()).filter(Boolean);
    if (list.length === 0) { setNotice({ error: true, text: t("lgt_keywords_required") }); return; }
    busy.current = true;
    setComposing(true);
    setNotice(null);
    try {
      // One id per click: repeating the call for a queued request never writes a second text.
      const request = { data: { giftId, keywords: list, language: lang, attemptId: crypto.randomUUID() } };
      const result = await settle(await compose(request), () => compose(request));
      if (!result.ok || !result.text.trim()) { setNotice({ error: true, text: t(errorKey(result.errorMessage)) }); return; }
      onDraft(result.text.trim().slice(0, GIFT_GREETING_MAX));
      onMode("manual");
      setNotice({ error: false, text: t("lgt_compose_done") });
    } catch {
      const offline = typeof navigator !== "undefined" && navigator.onLine === false;
      setNotice({ error: true, text: t(offline ? "lgt_err_not_sent" : "lgt_err_network") });
    } finally {
      busy.current = false;
      setComposing(false);
    }
  }

  return (
    <div className="space-y-3 rounded-2xl border border-border bg-background p-3">
      <div role="tablist" className="flex flex-wrap gap-2">
        {(["manual", "keywords"] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            onClick={() => onMode(m)}
            className={`rounded-full border px-3 py-1.5 text-sm transition-colors ${
              mode === m ? "border-primary/50 bg-primary/10 text-primary" : "border-border/60 bg-background text-muted-foreground hover:text-foreground"
            }`}
          >
            {t(m === "manual" ? "gift_card_greeting_write" : "gift_card_greeting_keywords")}
          </button>
        ))}
      </div>

      {mode === "manual" ? (
        <div>
          <textarea
            value={draft}
            onChange={(e) => { onDraft(e.target.value); setNotice(null); }}
            maxLength={GIFT_GREETING_MAX}
            rows={4}
            aria-label={t("gift_card_greeting_write")}
            placeholder={t("gift_card_greeting_ph")}
            className={`${FIELD} resize-y`}
          />
          <VoiceInputButton value={draft} onChange={onDraft} maxLength={GIFT_GREETING_MAX} />
          <p className="mt-1.5 text-xs text-muted-foreground">{t("gift_card_greeting_note")}</p>
          <div className="mt-3 text-xs font-medium text-foreground">{t("gift_card_greeting_font")}</div>
          <div role="radiogroup" aria-label={t("gift_card_greeting_font")} className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {fontChoices.map((choice) => (
              <button
                key={choice.value ?? "card"}
                type="button"
                role="radio"
                aria-checked={font === choice.value}
                onClick={() => onFont(choice.value)}
                className={`min-w-0 rounded-xl border px-2.5 py-1.5 text-left transition-colors ${
                  font === choice.value ? "border-primary bg-primary/10" : "border-border/60 bg-background hover:border-primary/60"
                }`}
              >
                <span className="block truncate text-lg leading-snug text-foreground" style={{ fontFamily: choice.family }}>{sample}</span>
                <span className="block truncate text-[11px] text-muted-foreground">{choice.label}</span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div>
          <input
            value={keywords}
            onChange={(e) => { onKeywords(e.target.value); setNotice(null); }}
            maxLength={KEYWORDS_MAX}
            aria-label={t("gc_keywords_label")}
            placeholder={t("gc_keywords_ph")}
            className={FIELD}
          />
          <VoiceInputButton value={keywords} onChange={onKeywords} separator=", " maxLength={KEYWORDS_MAX} />
          {isAuthenticated ? (
            <button
              type="button"
              onClick={() => void create()}
              disabled={composing}
              className="mt-2 inline-flex items-center gap-2 rounded-full border border-border/60 bg-background px-4 py-2 text-sm hover:bg-secondary disabled:opacity-50"
            >
              {composing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4 text-primary" />}
              {t("gift_card_greeting_create")}
            </button>
          ) : (
            <p className="mt-2 text-xs text-muted-foreground">
              {t("gift_card_greeting_signin")}{" "}
              <Link to="/login" className="font-medium text-foreground underline underline-offset-4">{t("gift_card_greeting_login")}</Link>
            </p>
          )}
        </div>
      )}

      {notice && (
        <p role={notice.error ? "alert" : "status"} className={`text-xs ${notice.error ? "text-destructive" : "text-muted-foreground"}`}>{notice.text}</p>
      )}
      {mode === "manual" && fit === "too_long" && <p role="alert" className="text-sm font-medium text-destructive">{t("gift_card_greeting_too_long")}</p>}
      {mode === "manual" && fit === "ok" && (
        <p role="status" className="text-xs text-muted-foreground">{t(saved ? "gift_card_greeting_saved" : "gift_card_greeting_fits")}</p>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => { finishActiveDictation(); onAccept(); }}
          disabled={fit !== "ok" || saved}
          className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Check className="h-4 w-4" />
          {t("gift_card_greeting_save")}
        </button>
        {canRemove && (
          <button
            type="button"
            onClick={() => { finishActiveDictation(); setNotice(null); onRemove(); }}
            className="inline-flex items-center gap-2 rounded-full border border-border bg-background px-4 py-2 text-sm font-medium text-foreground hover:border-destructive/60"
          >
            <Trash2 className="h-4 w-4" />
            {t("gift_card_greeting_remove")}
          </button>
        )}
      </div>
    </div>
  );
}
