// Full-size viewer for the saved image variants of an unfinished Create Card
// order. Shows the stored file at its original resolution (no re-encoding, no
// new storage object); choosing a variant never generates or charges.

import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Check, X, ZoomIn, ZoomOut } from "lucide-react";
import { useI18n } from "@/lib/i18n";

const COPY: Record<string, { close: string; zoomIn: string; zoomOut: string; prev: string; next: string; choose: string; chosen: string; of: string }> = {
  ru: { close: "Закрыть", zoomIn: "Увеличить", zoomOut: "Уменьшить", prev: "Предыдущий вариант", next: "Следующий вариант", choose: "Выбрать этот вариант", chosen: "Выбран", of: "из" },
  uk: { close: "Закрити", zoomIn: "Збільшити", zoomOut: "Зменшити", prev: "Попередній варіант", next: "Наступний варіант", choose: "Вибрати цей варіант", chosen: "Вибрано", of: "з" },
  en: { close: "Close", zoomIn: "Zoom in", zoomOut: "Zoom out", prev: "Previous variant", next: "Next variant", choose: "Choose this variant", chosen: "Chosen", of: "of" },
  de: { close: "Schließen", zoomIn: "Vergrößern", zoomOut: "Verkleinern", prev: "Vorherige Variante", next: "Nächste Variante", choose: "Diese Variante wählen", chosen: "Gewählt", of: "von" },
  pl: { close: "Zamknij", zoomIn: "Powiększ", zoomOut: "Pomniejsz", prev: "Poprzedni wariant", next: "Następny wariant", choose: "Wybierz ten wariant", chosen: "Wybrany", of: "z" },
  fr: { close: "Fermer", zoomIn: "Agrandir", zoomOut: "Réduire", prev: "Variante précédente", next: "Variante suivante", choose: "Choisir cette variante", chosen: "Choisie", of: "sur" },
};
const ZOOMS = [1, 1.5, 2, 3, 4];

export function VariantViewer({
  variants,
  index,
  selectedId,
  onIndex,
  onChoose,
  onClose,
}: {
  variants: { id: string; imageUrl: string }[];
  index: number;
  selectedId: string | null;
  onIndex: (i: number) => void;
  onChoose: (v: { id: string; imageUrl: string }) => void;
  onClose: () => void;
}) {
  const { lang } = useI18n();
  const c = COPY[lang] ?? COPY.en!;
  const [zoom, setZoom] = useState(0);
  const v = variants[index];
  const scale = ZOOMS[zoom]!;

  useEffect(() => setZoom(0), [index]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowLeft" && index > 0) onIndex(index - 1);
      if (e.key === "ArrowRight" && index < variants.length - 1) onIndex(index + 1);
    };
    window.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [index, variants.length, onClose, onIndex]);

  if (!v) return null;
  const chosen = selectedId === v.id;
  const btn = "grid h-11 w-11 shrink-0 place-items-center rounded-full border border-white/25 text-white transition hover:bg-white/10 disabled:opacity-40";

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex flex-col bg-black/90">
      <div className="flex items-center justify-between gap-2 p-3 text-white">
        <span className="min-w-0 truncate text-sm">{index + 1} {c.of} {variants.length}</span>
        <div className="flex shrink-0 items-center gap-2">
          <button type="button" className={btn} aria-label={c.zoomOut} disabled={zoom === 0} onClick={() => setZoom((z) => Math.max(0, z - 1))}><ZoomOut className="h-5 w-5" /></button>
          <button type="button" className={btn} aria-label={c.zoomIn} disabled={zoom === ZOOMS.length - 1} onClick={() => setZoom((z) => Math.min(ZOOMS.length - 1, z + 1))}><ZoomIn className="h-5 w-5" /></button>
          <button type="button" className={btn} aria-label={c.close} onClick={onClose}><X className="h-5 w-5" /></button>
        </div>
      </div>

      {/* Scrollable when zoomed; native pinch-zoom stays available on touch devices. */}
      <div className="relative min-h-0 flex-1 overflow-auto [touch-action:pan-x_pan-y_pinch-zoom]" onClick={(e) => { if (e.target === e.currentTarget && zoom === 0) onClose(); }}>
        <div className="flex min-h-full min-w-full items-center justify-center p-2" style={{ width: scale > 1 ? `${scale * 100}%` : undefined }}>
          <img
            key={v.imageUrl}
            src={v.imageUrl}
            crossOrigin="anonymous"
            alt=""
            onClick={() => setZoom((z) => (z === 0 ? 2 : 0))}
            className={`block select-none ${scale > 1 ? "max-w-none cursor-zoom-out" : "max-h-[calc(100dvh-10rem)] max-w-full cursor-zoom-in"}`}
            style={scale > 1 ? { width: "100%", height: "auto" } : undefined}
            draggable={false}
            onContextMenu={(e) => e.preventDefault()}
          />
        </div>
      </div>

      <div className="flex items-center justify-center gap-3 p-3">
        <button type="button" className={btn} aria-label={c.prev} disabled={index === 0} onClick={() => onIndex(index - 1)}><ChevronLeft className="h-5 w-5" /></button>
        <button
          type="button"
          disabled={chosen}
          onClick={() => { onChoose(v); onClose(); }}
          className="inline-flex min-h-11 items-center gap-2 rounded-full bg-gold-gradient px-5 py-2 text-sm font-medium text-primary-foreground shadow-warm disabled:opacity-70"
        >
          <Check className="h-4 w-4" /> {chosen ? c.chosen : c.choose}
        </button>
        <button type="button" className={btn} aria-label={c.next} disabled={index === variants.length - 1} onClick={() => onIndex(index + 1)}><ChevronRight className="h-5 w-5" /></button>
      </div>
    </div>
  );
}
