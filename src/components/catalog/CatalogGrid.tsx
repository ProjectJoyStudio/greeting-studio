import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Sparkles } from "lucide-react";

import { PublicCardText } from "@/components/card/PublicCardText";
import { CardLightbox, type LightboxCard } from "@/components/card/CardLightbox";
import { useI18n } from "@/lib/i18n";
import { groupText } from "@/lib/catalog/group-i18n";
import type { CardRow } from "@/lib/catalog/usePublicCards";

const gradients = [
  "linear-gradient(160deg, oklch(0.9 0.09 55), oklch(0.6 0.15 30))",
  "linear-gradient(160deg, oklch(0.86 0.11 20), oklch(0.5 0.15 10))",
  "linear-gradient(160deg, oklch(0.9 0.08 90), oklch(0.6 0.13 65))",
  "linear-gradient(160deg, oklch(0.85 0.08 340), oklch(0.5 0.12 340))",
  "linear-gradient(160deg, oklch(0.88 0.09 150), oklch(0.5 0.11 165))",
  "linear-gradient(160deg, oklch(0.85 0.07 240), oklch(0.4 0.09 260))",
  "linear-gradient(160deg, oklch(0.9 0.07 45), oklch(0.42 0.11 30))",
  "linear-gradient(160deg, oklch(0.88 0.1 75), oklch(0.55 0.14 55))",
  "linear-gradient(160deg, oklch(0.85 0.05 200), oklch(0.5 0.08 220))",
];

/** Cards render in their stored aspect ratio — never cropped or stretched. */
const aspectOf = (card: CardRow) => {
  const w = card.background?.width ?? 0;
  const h = card.background?.height ?? 0;
  if (w > 0 && h > 0) return `${w}:${h}`;
  const o = card.background?.orientation;
  if (o === "square") return "1:1";
  if (o === "horizontal") return "5:4";
  return "4:5";
};

export function CatalogGrid({
  cards,
  dense,
  loading,
  emptyText,
  error,
  onRetry,
  hasMore,
  loadingMore,
  moreError,
  onLoadMore,
}: {
  cards: CardRow[];
  /** Dense layout is used by the complete "All" catalog only. */
  dense: boolean;
  loading?: boolean;
  emptyText?: string;
  /** The first page could not be loaded. */
  error?: boolean;
  onRetry?: () => void;
  /** The server has further cards for the current category and search. */
  hasMore?: boolean;
  loadingMore?: boolean;
  /** A further page failed; the cards already shown stay. */
  moreError?: boolean;
  onLoadMore?: () => void;
}) {
  const { t, lang } = useI18n();
  const [preview, setPreview] = useState<LightboxCard | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  // The next page is requested as the visitor nears the end of the list. No
  // observer exists while a request runs or after a failure, so scrolling
  // cannot start a second request or retry in a loop.
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore || loadingMore || moreError || !onLoadMore) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) onLoadMore();
      },
      { rootMargin: "600px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [cards.length, hasMore, loadingMore, moreError, onLoadMore]);

  const openPreview = useCallback(
    (card: CardRow, gradient: string, text: string) =>
      setPreview({
        id: card.id,
        backgroundId: card.background?.id ?? null,
        imageUrl: card.background?.image_url ?? null,
        gradient,
        aspectRatio: aspectOf(card),
        text,
        designs: card.text_designs,
      }),
    [],
  );

  if (loading) return <p className="py-16 text-center text-sm text-muted-foreground">…</p>;

  if (error) {
    return (
      <div role="alert" className="flex flex-col items-center gap-4 py-16 text-center">
        <p className="text-sm text-muted-foreground">{groupText("cardsError", lang)}</p>
        {onRetry && (
          <button type="button" onClick={onRetry} className="rounded-full border border-border bg-card/70 px-4 py-1.5 text-xs font-medium text-foreground/80 transition hover:border-primary/40">
            {groupText("retry", lang)}
          </button>
        )}
      </div>
    );
  }

  if (cards.length === 0) {
    return (
      <div className="flex flex-col items-center gap-5 py-16 text-center">
        <p className="text-sm text-muted-foreground">{emptyText ?? t("catalog_no_results")}</p>
        <Link
          to="/studio"
          className="inline-flex items-center gap-2 rounded-full bg-gold-gradient px-5 py-2 text-sm font-medium text-primary-foreground shadow-warm transition hover:opacity-95"
        >
          <Sparkles className="h-4 w-4" />
          {t("cta_create_gift")}
        </Link>
      </div>
    );
  }

  return (
    <>
      <div
        className={
          dense
            ? "grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7"
            : "grid grid-cols-2 gap-4 md:grid-cols-3"
        }
      >
        {cards.map((c, i) => {
          const tr = c.translations.find((x) => x.language_code === lang) ?? [...c.translations].sort((a,b) => a.language_code.localeCompare(b.language_code))[0];
          const wish = tr?.greeting_text || t("catalog_card_wish");
          const gradient = gradients[i % gradients.length];
          const ratio = aspectOf(c);
          return (
            <button
              type="button"
              key={c.id}
              onClick={() => openPreview(c, gradient, wish)}
              className="group relative block w-full overflow-hidden rounded-xl border border-border/60 bg-muted transition hover:-translate-y-0.5 hover:shadow-warm"
              style={{ aspectRatio: ratio.replace(":", " / ") }}
            >
              {c.background?.thumb_url || c.background?.image_url ? (
                <img
                  src={c.background.thumb_url ?? c.background.image_url ?? ""}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="absolute inset-0 h-full w-full object-cover"
                />
              ) : (
                <span className="absolute inset-0" style={{ backgroundImage: gradient }} />
              )}
              <PublicCardText text={wish} designs={c.text_designs} lang={lang} aspectRatio={ratio} />
            </button>
          );
        })}
      </div>
      <div ref={sentinelRef} className="flex h-12 items-center justify-center gap-3" aria-live="polite">
        {loadingMore && <p className="text-sm text-muted-foreground">{groupText("loading", lang)}</p>}
        {moreError && !loadingMore && (
          <>
            <p role="alert" className="text-sm text-muted-foreground">{groupText("cardsError", lang)}</p>
            {onLoadMore && (
              <button type="button" onClick={onLoadMore} className="rounded-full border border-border bg-card/70 px-4 py-1.5 text-xs font-medium text-foreground/80 transition hover:border-primary/40">
                {groupText("retry", lang)}
              </button>
            )}
          </>
        )}
      </div>

      {preview && (
        <CardLightbox
          key={`${preview.id}:${lang}`}
          card={preview}
          lang={lang}
          onClose={() => setPreview(null)}
          labels={{
            send: t("cta_send") !== "cta_send" ? t("cta_send") : "Send",
            download: t("cta_download") !== "cta_download" ? t("cta_download") : "Download",
            favorite: t("cta_favorite") !== "cta_favorite" ? t("cta_favorite") : "Favorite",
            close: t("close") !== "close" ? t("close") : "Close",
          }}
        />
      )}
    </>
  );
}