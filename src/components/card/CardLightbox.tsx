// ---------------------------------------------------------------------------
// Enlarged card preview. Renders only the artwork plus its greeting text —
// every label, badge and action control lives outside the card image.
// ---------------------------------------------------------------------------

import { useEffect, useState } from "react";
import { notifyDeliveryProblem } from "@/components/content-marking/marking-hold";
import { holdCode } from "@/lib/content-marking/hold";
import { Download, Heart, Loader2, Send, X } from "lucide-react";
import { toast } from "sonner";

import { useI18n } from "@/lib/i18n";
import { useServerFn } from "@tanstack/react-start";
import { canShareFiles, shareMediaFile } from "@/lib/share/share-media";
import { getCatalogDeliveryAvailability, getCatalogPictureExport } from "@/lib/content-marking/release.functions";

import { catalogDeliveryText } from "@/lib/catalog/delivery-i18n";
import { composeCatalogImage } from "@/lib/catalog/finished-image";
import { saveBlobAs } from "@/lib/greeting-card/card-export";
import { PublicCardText } from "./PublicCardText";
import type { PublicTextDesignRow } from "@/lib/public-catalog.functions";

export type LightboxCard = {
  id: string;
  /** The catalog picture behind the card, for the release check of AI content marking. */
  backgroundId?: string | null;
  imageUrl: string | null;
  gradient: string;
  aspectRatio: string;
  text: string;
  designs: PublicTextDesignRow[] | undefined;
};

export function CardLightbox({
  card,
  lang,
  onClose,
  labels,
}: {
  card: LightboxCard;
  lang: string;
  onClose: () => void;
  labels: { send: string; download: string; favorite: string; close: string };
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState<"download" | "share" | null>(null);
  const [canFileShare, setCanFileShare] = useState(false);
  const exportRule = useServerFn(getCatalogPictureExport);
  const availabilityRule = useServerFn(getCatalogDeliveryAvailability);
  const [availability, setAvailability] = useState<Awaited<ReturnType<typeof getCatalogDeliveryAvailability>> | null>(null);
  const [prepared, setPrepared] = useState<{ file: File; signature: string; url: string; text: string; designs: PublicTextDesignRow[] } | null>(null);
  const [preparationError, setPreparationError] = useState(false);
  const language = (['en','ru','uk','pl','de','fr'].includes(lang) ? lang : 'en') as 'en'|'ru'|'uk'|'pl'|'de'|'fr';

  useEffect(() => { setCanFileShare(canShareFiles()); }, []);
  useEffect(() => {
    let cancelled = false;
    setPrepared(null); setAvailability(null); setPreparationError(false);
    async function prepare() {
      try {
        const access = await availabilityRule({ data: { cardId: card.id } });
        if (cancelled) return;
        setAvailability(access);
        if (!access.download.allowed && !access.share.allowed) return;
        const rule = await exportRule({ data: { cardId: card.id, action: access.download.allowed ? 'download' : 'share', lang: language } });
        if (cancelled) return;
        if (rule.mode === 'held') throw new Error(rule.hold ? holdCode(rule.hold) : 'release_held');
        const text = rule.text || card.text;
        const file = await composeCatalogImage({ url: rule.url, text, designs: rule.designs, lang: language, aspectRatio: card.aspectRatio });
        if (!cancelled) setPrepared({ file, signature: JSON.stringify([text,rule.designs,rule.sourceKey]), url: rule.url, text, designs: rule.designs });
      } catch (error) {
        if (!cancelled) { setPreparationError(true); notifyDeliveryProblem(error,t,'sh_failed'); }
      }
    }
    void prepare();
    return () => { cancelled = true; };
  }, [card.id, language, availabilityRule, exportRule]);

  async function deliver(action: 'download'|'share') {
    if (busy || !prepared) return;
    setBusy(action);
    try {
      // Re-read mode and individual permission at the moment of each delivery.
      const rule = await exportRule({ data: { cardId: card.id, action, lang: language } });
      if (rule.mode === 'held') {
        if (rule.hold) throw new Error(holdCode(rule.hold));
        toast.error(catalogDeliveryText(rule.reason === 'advertisement' ? 'advertisement' : 'blocked',lang));
        setPrepared(null);
        setAvailability({ download: { allowed: false, reason: rule.reason ?? null }, share: { allowed: false, reason: rule.reason ?? null } });
        return;
      }
      if (prepared.signature !== JSON.stringify([rule.text || card.text,rule.designs,rule.sourceKey])) {
        setPrepared(null); setPreparationError(true);
        toast.error(catalogDeliveryText('failed',lang)); return;
      }
      if (action === 'download') saveBlobAs(prepared.file,prepared.file.name);
      else {
        const result = await shareMediaFile({ url: '', file: prepared.file, filename: prepared.file.name, mimeType: 'image/png' });
        if (result === 'unsupported') toast.info(t('sh_unsupported'));
        else if (result === 'failed') toast.error(t('sh_failed'));
      }
    } catch (error) { notifyDeliveryProblem(error,t,'sh_failed'); }
    finally { setBusy(null); }
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    // Locking overflow keeps the catalog scroll position intact on close.
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // The device back action closes the preview instead of leaving the page.
    window.history.pushState({ lightbox: card.id }, "");
    const onPop = () => onClose();
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("popstate", onPop);
      document.body.style.overflow = previous;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card.id]);

  const dismiss = () => {
    if (window.history.state?.lightbox === card.id) window.history.back();
    else onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={dismiss}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-5 bg-black/75 p-4 backdrop-blur-sm"
    >
      <button
        type="button"
        aria-label={labels.close}
        onClick={dismiss}
        className="absolute right-4 top-4 grid h-10 w-10 place-items-center rounded-full border border-white/25 text-white/90 transition hover:bg-white/10"
      >
        <X className="h-5 w-5" />
      </button>

      {/* The image itself sizes the box, so the card is never cropped or padded. */}
      <div onClick={dismiss} className="relative overflow-hidden rounded-2xl leading-none shadow-2xl">
        {card.imageUrl ? (
          <img
            src={prepared?.url ?? card.imageUrl}
            alt=""
            className="block max-h-[80vh] w-auto max-w-[min(92vw,720px)] select-none [-webkit-touch-callout:none]"
            draggable={false}
            onDragStart={(e) => e.preventDefault()}
            onContextMenu={(e) => e.preventDefault()}
          />
        ) : (
          <div
            className="max-w-[min(92vw,720px)]"
            style={{
              width: "min(92vw, 720px)",
              aspectRatio: card.aspectRatio.replace(":", " / "),
              backgroundImage: card.gradient,
            }}
          />
        )}
        <PublicCardText text={prepared?.text ?? card.text} designs={prepared?.designs ?? card.designs} lang={lang} aspectRatio={card.aspectRatio} />
      </div>

      <p aria-live="polite" className="max-w-lg text-center text-sm text-white/90">
        {preparationError ? catalogDeliveryText('failed',lang) : availability && !availability.download.allowed && !availability.share.allowed
          ? catalogDeliveryText(availability.download.reason === 'advertisement' || availability.share.reason === 'advertisement' ? 'advertisement' : 'blocked',lang)
          : !prepared ? catalogDeliveryText('preparing',lang) : null}
      </p>

      <div className="flex flex-wrap items-center justify-center gap-3" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          disabled={busy !== null || !prepared || !availability?.share.allowed}
          onClick={() => void deliver("share")}
          className="inline-flex items-center gap-2 rounded-full bg-gold-gradient px-5 py-2 text-sm font-medium text-primary-foreground shadow-warm transition hover:opacity-95 disabled:opacity-60"
        >
          {busy === "share" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          {canFileShare ? t("sh_share_image") : labels.send}
        </button>
        <button
          type="button"
          disabled={busy !== null || !prepared || !availability?.download.allowed}
          onClick={() => void deliver("download")}
          className="inline-flex items-center gap-2 rounded-full border border-white/30 px-5 py-2 text-sm text-white transition hover:bg-white/10 disabled:opacity-60"
        >
          {busy === "download" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
          {labels.download}
        </button>
        <button className="inline-flex items-center gap-2 rounded-full border border-white/30 px-5 py-2 text-sm text-white transition hover:bg-white/10">
          <Heart className="h-4 w-4" /> {labels.favorite}
        </button>
      </div>
    </div>
  );
}
