import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Loader2, Pause, Play, RotateCcw, X } from "lucide-react";

import { ViewerImage } from "./ViewerImage";
import { Button } from "@/components/ui/button";
import { hexToRgba } from "@/components/greeting-card/CardPreview";
import { useI18n } from "@/lib/i18n";
import { useIsMobile } from "@/hooks/use-mobile";
import { autoTurnAction, viewerPageWidth } from "@/lib/memory-book/viewer-navigation";
import { viewerStartPage } from "@/lib/memory-book/viewer-position";
import type { MemoryBookMaterial } from "@/lib/memory-book/materials";
import type { MemoryBookDecoration } from "@/lib/memory-book/decorations";
import {
  clampFrame,
  clampTextDesign,
  clampVideoFrame,
  emptySlot,
  findLayout,
  type MemoryBookAiDisclosure,
  type MemoryBookFrame,
  type MemoryBookPage,
  type MemoryBookPhotoSlot,
} from "@/lib/memory-book/pages";
import { AiPageMark } from "@/components/content-marking/AiPreviewMark";
import { BOOK_PAGE_ASPECT, pageMarkFallback, pageMarkLayers, pageMarkStyle } from "@/lib/memory-book/ai-mark";

function fill(text: string, vars: Record<string, string | number>) {
  return Object.entries(vars).reduce(
    (out, [key, value]) => out.replaceAll(`{${key}}`, String(value)),
    text,
  );
}

type Face =
  /** The front cover, with the composition the customer placed on it. */
  | { kind: "cover"; page: MemoryBookPage | null }
  | { kind: "page"; page: MemoryBookPage; number: number }
  /** The back cover: the very last physical face of the book. */
  | { kind: "back"; page: MemoryBookPage | null }
  | { kind: "blank" };

/** The photo composition of a page — exactly as it was arranged in the editor. */
export function PhotoComposition({
  layoutId,
  slots,
  frame,
  photos,
}: {
  layoutId: string | null;
  slots: MemoryBookPhotoSlot[];
  frame: MemoryBookFrame;
  photos: MemoryBookMaterial[];
}) {
  const layout = findLayout(layoutId);
  if (!layout) return null;
  return (
    <div
      className="absolute inset-0"
      style={{
        transform: `translate(${frame.x}%, ${frame.y}%) scale(${frame.scale})`,
        transformOrigin: "center center",
      }}
    >
      {layout.areas.map((area, i) => {
        const slot = slots[i] ?? emptySlot();
        const photo = photos.find((p) => p.id === slot.materialId) ?? null;
        return (
          <div
            key={i}
            className="absolute overflow-hidden rounded-md"
            style={{
              left: `${area.left}%`,
              top: `${area.top}%`,
              width: `${area.width}%`,
              height: `${area.height}%`,
            }}
          >
            {photo ? (
              <ViewerImage
                src={photo.url}
                alt=""
                draggable={false}
                className="h-full w-full select-none object-cover"
                style={{
                  transform: `translate(${slot.offsetX * 100}%, ${slot.offsetY * 100}%) scale(${slot.scale})`,
                }}
              />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Everything the finger does on a page video belongs to the video alone: the
 * book underneath must never see it, so it can neither turn nor drag. A second
 * tap within 400 ms opens the existing full-screen video.
 */
function VideoTouchGuard({
  onOpen,
  children,
  className,
  style,
}: {
  onOpen: () => void;
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const openRef = useRef(onOpen);
  openRef.current = onOpen;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const lastTap = { time: 0 };
    const swallow = (e: Event) => e.stopPropagation();
    const onTouchEnd = (e: TouchEvent) => {
      e.stopPropagation();
      const now = Date.now();
      if (now - lastTap.time < 400) {
        lastTap.time = 0;
        if (e.cancelable) e.preventDefault();
        openRef.current();
        return;
      }
      lastTap.time = now;
    };
    // Desktop: a double-click over the video opens the same full-screen viewer.
    const onDoubleClick = (e: MouseEvent) => {
      e.stopPropagation();
      e.preventDefault();
      openRef.current();
    };
    const events: Array<[string, EventListener, AddEventListenerOptions?]> = [
      ["dblclick", onDoubleClick as EventListener],
      ["mousedown", swallow],
      ["mouseup", swallow],
      ["click", swallow],
      ["pointerdown", swallow],
      ["pointerup", swallow],
      ["touchstart", swallow, { passive: true }],
      ["touchmove", swallow, { passive: true }],
      ["touchend", onTouchEnd as EventListener, { passive: false }],
    ];
    for (const [name, handler, options] of events)
      el.addEventListener(name, handler, options);
    return () => {
      for (const [name, handler] of events) el.removeEventListener(name, handler);
    };
  }, []);

  return (
    <div ref={ref} data-video-guard className={className} style={style}>
      {children}
    </div>
  );
}

/**
 * The gesture layer of one page face.
 *
 * Mouse (unchanged): a press that never moves belongs to the page, a second
 * click within 400 ms enlarges it, a press that moves drags the leaf.
 *
 * Touch: one tap turns the page, a second tap within 300 ms cancels that
 * pending turn and enlarges the page instead, and any finger movement drops
 * both and lets the book's own physical turn take over.
 */
function PhotoTapLayer({
  label,
  canOpen,
  onOpen,
  onTurn,
  onCancelTurn,
  frozen = false,
}: {
  label: string;
  canOpen: boolean;
  onOpen: () => void;
  onTurn: (direction: -1 | 1) => void;
  onCancelTurn: () => void;
  frozen?: boolean;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const moved = useRef(false);
  const lastTap = useRef(0);
  const lastTouch = useRef(0);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openRef = useRef(onOpen);
  openRef.current = onOpen;
  const turnRef = useRef(onTurn);
  turnRef.current = onTurn;
  const canOpenRef = useRef(canOpen);
  canOpenRef.current = canOpen;
  const cancelRef = useRef(onCancelTurn);
  cancelRef.current = onCancelTurn;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;

    const clearPending = () => {
      if (pending.current) clearTimeout(pending.current);
      pending.current = null;
    };

    const begin = (x: number, y: number) => {
      start.current = { x, y };
      moved.current = false;
    };
    const track = (x: number, y: number) => {
      const s = start.current;
      if (!s) return;
      if (Math.abs(x - s.x) > 8 || Math.abs(y - s.y) > 8) {
        moved.current = true;
        // Movement is a page-turn gesture: nothing may be waiting to fire.
        clearPending();
        lastTap.current = 0;
      }
    };
    /**
     * A mouse press that never moved is page business only. The started press
     * is cancelled inside the turn engine itself, so no turn can be waiting to
     * happen later — for example while the enlarged page is being closed.
     */
    const finish = () => {
      if (!start.current) return;
      start.current = null;
      if (moved.current) return;
      cancelRef.current();
      const now = Date.now();
      if (now - lastTap.current < 400) {
        lastTap.current = 0;
        if (canOpenRef.current) openRef.current();
      } else {
        lastTap.current = now;
      }
    };

    const onMouseDown = (e: MouseEvent) => begin(e.clientX, e.clientY);
    const onMouseMove = (e: MouseEvent) => track(e.clientX, e.clientY);
    const onTouchStart = (e: TouchEvent) => {
      lastTouch.current = Date.now();
      // A second finger press cancels the turn the first tap was waiting for.
      clearPending();
      const t = e.changedTouches[0];
      if (t) begin(t.clientX, t.clientY);
    };
    const onTouchMove = (e: TouchEvent) => {
      const t = e.changedTouches[0];
      if (t) track(t.clientX, t.clientY);
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (!start.current) return;
      const point = e.changedTouches[0];
      start.current = null;
      if (moved.current) return;
      // A still finger is ours: the book's own tap handling must not see it.
      e.stopPropagation();
      if (e.cancelable) e.preventDefault();
      cancelRef.current();
      const now = Date.now();
      if (now - lastTap.current < 300) {
        lastTap.current = 0;
        clearPending();
        if (canOpenRef.current) openRef.current();
        return;
      }
      lastTap.current = now;
      const rect = el.getBoundingClientRect();
      const x = point?.clientX ?? rect.left + rect.width / 2;
      const direction: -1 | 1 = x < rect.left + rect.width / 2 ? -1 : 1;
      pending.current = setTimeout(() => {
        pending.current = null;
        turnRef.current(direction);
      }, 300);
    };
    // A click that follows a tap is the browser's echo of that same tap.
    const swallowClick = (e: Event) => {
      e.stopPropagation();
      if (Date.now() - lastTouch.current < 800) e.preventDefault();
    };

    el.addEventListener("mousedown", onMouseDown);
    window.addEventListener("mousemove", onMouseMove);
    el.addEventListener("mouseup", finish);
    el.addEventListener("click", swallowClick);
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: true });
    el.addEventListener("touchend", onTouchEnd, { passive: false });

    return () => {
      clearPending();
      start.current = null;
      moved.current = false;
      lastTap.current = 0;
      el.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("mousemove", onMouseMove);
      el.removeEventListener("mouseup", finish);
      el.removeEventListener("click", swallowClick);
      el.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
    };
  }, [frozen]);

  return <div ref={ref} role="presentation" aria-label={label} className="absolute inset-0" />;
}

/** One face of the book: the cover, one saved internal page, or the back. */
function BookFace({
  face,
  coverUrl,
  backCoverUrl,
  leafBackgroundUrl,
  photos,
  videos,
  library,
  onOpenPhotos,
  onOpenVideo,
  onTurn,
  onCancelTurn,
  frozen,
}: {
  face: Face;
  coverUrl: string | null;
  backCoverUrl: string | null;
  leafBackgroundUrl: string | null;
  photos: MemoryBookMaterial[];
  videos: MemoryBookMaterial[];
  library: MemoryBookDecoration[];
  onOpenPhotos?: (page: MemoryBookPage) => void;
  onOpenVideo?: (url: string) => void;
  onTurn: (direction: -1 | 1) => void;
  onCancelTurn: () => void;
  frozen: boolean;
}) {
  const { t } = useI18n();

  if ((face.kind === "cover" || face.kind === "back") && !face.page) {
    const url = face.kind === "back" ? backCoverUrl : coverUrl;
    return (
      <div
        className="relative h-full w-full bg-muted"
        style={{
          backgroundImage: url ? `url(${url})` : undefined,
          backgroundSize: "cover",
          backgroundPosition: "center",
        }}
      >
        <PhotoTapLayer
          label={t("mbpv_open_photos")}
          canOpen={false}
          onOpen={() => undefined}
          onTurn={onTurn}
          onCancelTurn={onCancelTurn}
          frozen={frozen}
        />
      </div>
    );
  }

  if (face.kind === "blank") {
    return (
      <div className="flex h-full w-full items-center justify-center bg-muted/60 text-sm text-muted-foreground">
        {t("mbpv_end")}
      </div>
    );
  }

  const page = face.page;
  if (!page) return null;
  const background =
    face.kind === "cover"
      ? coverUrl
      : face.kind === "back"
        ? backCoverUrl
        : (page.backgroundUrl ?? leafBackgroundUrl ?? null);
  const textDesign = clampTextDesign(page.textDesign);
  const frame = clampFrame(page.frame);
  const videoFrame = clampVideoFrame(page.videoFrame);
  const video = videos.find((v) => v.id === page.videoMaterialId) ?? null;
  const hasPhotos = Boolean(findLayout(page.layout));

  return (
    <div
      className="relative h-full w-full overflow-hidden bg-card"
      style={{
        containerType: "inline-size",
        backgroundImage: background ? `url(${background})` : undefined,
        backgroundSize: "cover",
        backgroundPosition: "center",
      }}
    >
      {hasPhotos ? (
        <PhotoComposition
          layoutId={page.layout}
          slots={page.slots}
          frame={frame}
          photos={photos}
        />
      ) : null}
      <PhotoTapLayer
        label={t("mbpv_open_photos")}
        canOpen={Boolean(hasPhotos && onOpenPhotos)}
        onOpen={() => {
          if (onOpenPhotos) onOpenPhotos(page);
        }}
        onTurn={onTurn}
        onCancelTurn={onCancelTurn}
        frozen={frozen}
      />

      {page.text.trim() ? (
        <div
          className="pointer-events-none absolute select-none"
          style={{
            left: `${textDesign.x}%`,
            top: `${textDesign.y}%`,
            width: `${textDesign.width}%`,
            transform: "translate(-50%, -50%)",
            textAlign: textDesign.align,
            color: textDesign.color,
            fontFamily: textDesign.fontFamily,
            fontSize: `${textDesign.fontSize}cqw`,
            lineHeight: 1.25,
            whiteSpace: "pre-wrap",
            wordBreak: "break-word",
            textShadow: textDesign.shadow ? "0 2px 10px rgba(0,0,0,0.55)" : undefined,
            WebkitTextStroke: textDesign.outline ? `0.02em ${textDesign.outlineColor}` : undefined,
            background: textDesign.background
              ? hexToRgba(textDesign.backgroundColor, textDesign.backgroundOpacity)
              : undefined,
            padding: textDesign.background ? "0.6em 0.8em" : undefined,
            borderRadius: textDesign.background ? "0.6em" : undefined,
          }}
        >
          {page.text}
        </div>
      ) : null}

      {video ? (
        <VideoTouchGuard
          onOpen={() => onOpenVideo?.(video.url)}
          className="absolute overflow-hidden rounded-xl bg-foreground shadow-lg"
          style={{
            left: `${videoFrame.x}%`,
            top: `${videoFrame.y}%`,
            width: `${videoFrame.width}%`,
            height: `${videoFrame.height}%`,
          }}
        >
          <video
            src={video.url}
            preload="metadata"
            playsInline
            muted
            className="pointer-events-none h-full w-full bg-foreground object-cover"
          />
          <div className="absolute inset-0 flex items-center justify-center bg-foreground/20">
            <Button
              type="button" size="icon" variant="secondary"
              aria-label={t("mbpv_play")}
              className="flex h-12 w-12 items-center justify-center rounded-full bg-background/85"
              onPointerDown={(e) => e.stopPropagation()}
              onPointerUp={(e) => {
                // Mouse keeps its single click; a finger uses the double tap.
                e.stopPropagation();
                if (e.pointerType === "mouse") onOpenVideo?.(video.url);
              }}
            >
              <Play className="h-6 w-6" aria-hidden />
            </Button>
          </div>
        </VideoTouchGuard>
      ) : null}

      {page.decorations.map((item) => {
        const source = library.find((d) => d.id === item.decorationId);
        if (!source?.url) return null;
        return (
          <div
            key={item.id}
            className="pointer-events-none absolute"
            style={{
              left: `${item.x}%`,
              top: `${item.y}%`,
              width: `${item.size}%`,
              transform: `translate(-50%, -50%) rotate(${item.rotation}deg)`,
            }}
          >
            {item.color && source.fileType === "svg" ? (
              <>
                <img src={source.url} alt="" draggable={false} className="block w-full opacity-0" />
                <span
                  aria-hidden
                  className="absolute inset-0"
                  style={{
                    backgroundColor: item.color,
                    WebkitMaskImage: `url(${source.url})`,
                    maskImage: `url(${source.url})`,
                    WebkitMaskRepeat: "no-repeat",
                    maskRepeat: "no-repeat",
                    WebkitMaskSize: "contain",
                    maskSize: "contain",
                    WebkitMaskPosition: "center",
                    maskPosition: "center",
                  }}
                />
              </>
            ) : (
              <img src={source.url} alt={source.name} draggable={false} className="block w-full" />
            )}
          </div>
        );
      })}
    </div>
  );
}

type FlipBookApi = {
  flipNext: () => void;
  flipPrev: () => void;
  getCurrentPageIndex: () => number;
  /** Jumps straight to a face, used by the "Start over" action. */
  turnToPage?: (page: number) => void;

  /** Ends a started press WITHOUT turning anything (second argument = handled). */
  userStop?: (point: { x: number; y: number }, handled?: boolean) => void;
  getUI?: () => { touchPoint?: unknown } | null;
  /** Lifecycle-patched engine cancels folding without changing the current page. */
  cancelInteraction?: () => void;
};

/** Everything one assembled Memory Book needs in order to be shown. */
export interface MemoryBookBookData {
  pages: Record<number, MemoryBookPage>;
  order: number[];
  materials: MemoryBookMaterial[];
  library: MemoryBookDecoration[];
  coverUrl: string | null;
  backCoverUrl: string | null;
  leafBackgroundUrl: string | null;
  musicUrl: string | null;
  musicEnabled: boolean;
  musicVolume: number;
  /**
   * The composed pages that show the visible AI disclosure, decided on the server. One icon per
   * page stands for all its parts; absent while AI content marking is switched off.
   */
  aiDisclosure?: MemoryBookAiDisclosure | null;
}

/**
 * The book itself: the physical leaves, the gestures, the enlarged photo and
 * video views and the background music. It receives already-loaded data and
 * never reads or writes anything by itself, which is what allows exactly the
 * same book to run online and from a local offline package.
 */
export function MemoryBookBook({
  data,
  onMusicEnabledChange,
  onMusicVolumeChange,
}: {
  data: MemoryBookBookData;
  onMusicEnabledChange?: (enabled: boolean) => void;
  onMusicVolumeChange?: (volume: number) => void;
}) {
  const { t, lang } = useI18n();
  const isMobile = useIsMobile();

  const {
    pages,
    order,
    materials,
    library,
    coverUrl,
    backCoverUrl,
    leafBackgroundUrl,
    musicUrl,
  } = data;
  // Kept as one stable value: the faces below are rebuilt only when the list itself changes.
  const aiPages = useMemo(() => new Set(data.aiDisclosure?.pages ?? []), [data.aiDisclosure]);
  const aiTones = data.aiDisclosure?.tones;
  // The appearance saved in the administration, as it arrived with the book data.
  const aiLook = JSON.stringify(data.aiDisclosure?.look ?? null);
  const aiStyle = useMemo(() => pageMarkStyle({ pages: [], ...(JSON.parse(aiLook) ? { look: JSON.parse(aiLook) } : {}) }), [aiLook]);

  const [photoPage, setPhotoPage] = useState<MemoryBookPage | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [auto, setAuto] = useState(false);
  const [readerError, setReaderError] = useState(false);
  const [mediaError, setMediaError] = useState(false);
  const [loadVersion, setLoadVersion] = useState(0);
  const controls = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState(0);
  // The engine may emit a flip before React commits the corresponding state.
  // Keep its last physical face synchronously for responsive replacement.
  const positionRef = useRef(0);
  // True while the engine is folding or turning a leaf. Replacing the engine
  // in that window loses the turn it has not reported yet, so new sizes wait.
  const turningRef = useRef(false);
  const [idleTick, setIdleTick] = useState(0);
  const [width, setWidth] = useState(0);
  const [availableHeight, setAvailableHeight] = useState(0);
  const [Flip, setFlip] = useState<React.ComponentType<Record<string, unknown>> | null>(null);
  // Background music of this exact book: one composition, playing in a loop.
  const [musicOn, setMusicOn] = useState(data.musicEnabled);
  const [musicVolume, setMusicVolume] = useState(data.musicVolume);
  const music = useRef<HTMLAudioElement | null>(null);
  const musicOnRef = useRef(data.musicEnabled);
  const musicVolumeRef = useRef(data.musicVolume);
  const wrapper = useRef<HTMLDivElement | null>(null);
  const book = useRef<{ pageFlip: () => FlipBookApi } | null>(null);
  const overlay = useRef<HTMLDivElement | null>(null);
  // While a photo or video is enlarged the book is frozen: it must not react
  // to any movement happening above it.
  const frozen = photoPage !== null || videoUrl !== null;
  const frozenRef = useRef(frozen);
  frozenRef.current = frozen;
  musicOnRef.current = musicOn;
  musicVolumeRef.current = musicVolume;

  // The saved sound settings of the book arrive with the data.
  useEffect(() => {
    setMusicOn(data.musicEnabled);
  }, [data.musicEnabled]);
  useEffect(() => {
    setMusicVolume(data.musicVolume);
  }, [data.musicVolume]);

  /**
   * Cancels any started press inside the book so nothing can turn later. The
   * turn engine is told the gesture was already handled, which drops it
   * without moving the book by even one leaf.
   */
  const settleBook = useCallback(() => {
    const api = book.current?.pageFlip?.();
    if (!api) return;
    try {
      if (api.cancelInteraction) {
        api.cancelInteraction();
        return;
      }
      api.userStop?.({ x: 0, y: 0 }, true);
      const ui = api.getUI?.();
      if (ui && typeof ui === "object" && "touchPoint" in ui) {
        (ui as { touchPoint: unknown }).touchPoint = null;
      }
    } catch {
      /* the engine is not ready yet — there is nothing pending to cancel */
    }
  }, []);

  // Every pointer or touch signal that does not belong to the enlarged view is
  // swallowed before the page-turn engine can see it.
  useLayoutEffect(() => {
    if (!frozen) return;
    settleBook();
    const block = (e: Event) => {
      const target = e.target;
      const activeOverlay = overlay.current;
      if (!activeOverlay?.isConnected) return;
      if (target instanceof Node && activeOverlay.contains(target)) return;
      e.stopImmediatePropagation();
      e.stopPropagation();
    };
    const types = [
      "mousedown",
      "mousemove",
      "mouseup",
      "click",
      "touchstart",
      "touchmove",
      "touchend",
      "wheel",
    ];
    for (const type of types) window.addEventListener(type, block, true);
    return () => {
      for (const type of types) window.removeEventListener(type, block, true);
      // Closing the enlarged view must leave nothing pending either.
      settleBook();
    };
  }, [frozen, settleBook]);

  // The real page-turn engine touches the DOM, so it is only loaded in the
  // browser, after hydration.
  useEffect(() => {
    let alive = true;
    void import("react-pageflip").then((mod) => {
      if (alive) {
        setReaderError(false);
        setFlip(() => mod.default as unknown as React.ComponentType<Record<string, unknown>>);
      }
    }).catch(() => { if (alive) setReaderError(true); });
    return () => {
      alive = false;
    };
  }, [loadVersion]);

  // The book is scaled to the space available, keeping the page proportions.
  // Both the free width and the free height below the header are measured, so
  // a phone held sideways still shows the whole book without scrolling.
  useEffect(() => {
    const el = wrapper.current;
    if (!el) return;

    const measure = () => {
      setWidth(el.clientWidth);
      const rect = el.getBoundingClientRect();
      const vv = typeof window !== "undefined" ? window.visualViewport : null;
      const viewH = vv?.height ?? window.innerHeight;
      // Space kept for the buttons under the book; the book is expected to sit
      // right below the header, so a long scroll position is ignored.
      const top = Math.max(0, Math.min(rect.top, 96));
      setAvailableHeight(Math.max(80, Math.round(viewH - top - (controls.current?.offsetHeight ?? 130) - 32)));
    };

    const observer = new ResizeObserver(measure);
    const viewport = window.visualViewport;
    observer.observe(el);
    if (controls.current) observer.observe(controls.current);
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("orientationchange", measure);
    viewport?.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("orientationchange", measure);
      viewport?.removeEventListener("resize", measure);
    };
  }, []);

  // Turning a leaf by hand should not require dragging it across the whole
  // book: after a short, clear drag, letting go finishes the turn. The leaf
  // itself still follows the finger or mouse exactly as before.
  useLayoutEffect(() => {
    const el = wrapper.current;
    if (!el) return;

    let from: { x: number; y: number } | null = null;
    let now: { x: number; y: number } | null = null;

    const point = (e: Event) => {
      const touch = (e as TouchEvent).changedTouches?.[0];
      if (touch) return { x: touch.clientX, y: touch.clientY };
      const mouse = e as MouseEvent;
      return { x: mouse.clientX, y: mouse.clientY };
    };

    const onDown = (e: Event) => {
      if (frozenRef.current) return;
      if (!(e.target instanceof Element) || !e.target.closest(".stf__parent") || e.target.closest("[data-video-guard]")) return;
      from = point(e);
      now = from;
    };
    const onMove = (e: Event) => {
      if (from) now = point(e);
    };
    const onUp = (e: Event) => {
      const started = from;
      const ended = now;
      from = null;
      now = null;
      if (!started || !ended || frozenRef.current) return;
      const dx = ended.x - started.x;
      const dy = ended.y - started.y;
      if (Math.abs(dx) < 40 || Math.abs(dy) > Math.abs(dx) * 1.5) return;
      // One release owns a completed drag/swipe. A synthetic movement plus
      // the engine's release used to compete and could return the leaf.
      e.stopImmediatePropagation();
      if (e.cancelable) e.preventDefault();
      settleBook();
      const api = book.current?.pageFlip?.();
      if (!api) return;
      try { if (dx < 0) api.flipNext(); else api.flipPrev(); }
      catch { setAuto(false); setReaderError(true); }
    };

    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("touchstart", onDown, true);
    window.addEventListener("mousemove", onMove, true);
    window.addEventListener("touchmove", onMove, true);
    window.addEventListener("mouseup", onUp, true);
    window.addEventListener("touchend", onUp, { capture: true, passive: false });
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("touchstart", onDown, true);
      window.removeEventListener("mousemove", onMove, true);
      window.removeEventListener("touchmove", onMove, true);
      window.removeEventListener("mouseup", onUp, true);
      window.removeEventListener("touchend", onUp, true);
    };
  }, [frozen, settleBook]);

  const photos = useMemo(() => materials.filter((m) => m.kind === "photo"), [materials]);
  const videos = useMemo(() => materials.filter((m) => m.kind === "video"), [materials]);

  /** Every face of the book in the CURRENT leaf order: cover first. */
  const faces = useMemo<Face[]>(() => {
    const list: Face[] = [{ kind: "cover", page: pages[0] ?? null }];
    for (const leaf of order) {
      for (const side of [1, 2]) {
        const pageIndex = (leaf - 1) * 2 + side;
        const page = pages[pageIndex] ?? emptyLike(pageIndex);
        list.push({ kind: "page", page, number: pageIndex });
      }
    }
    // The back cover is the very last physical face of the book.
    list.push({ kind: "back", page: pages[-1] ?? null });
    if (list.length % 2 !== 0) list.splice(list.length - 1, 0, { kind: "blank" });
    return list;
  }, [order, pages]);

  const turn = useCallback((direction: -1 | 1) => {
    if (frozenRef.current || turningRef.current) return;
    const api = book.current?.pageFlip?.();
    if (!api) return;
    try {
      if (direction < 0) api.flipPrev(); else api.flipNext();
    } catch {
      setAuto(false);
      setReaderError(true);
    }
  }, []);
  const flipNext = useCallback(() => turn(1), [turn]);
  const flipPrev = useCallback(() => turn(-1), [turn]);

  // Returns the reader to the front cover without starting automatic viewing.
  const restart = useCallback(() => {
    setAuto(false);
    const flip = book.current?.pageFlip();
    if (!flip) return;
    settleBook();
    flip.turnToPage?.(0);
    positionRef.current = 0;
    setPosition(0);
  }, [settleBook]);


  // Keep a single clock: read live engine position, not a captured render.
  const faceCountRef = useRef(faces.length);
  faceCountRef.current = faces.length;
  useEffect(() => {
    if (!auto) return;
    const timer = window.setInterval(() => {
      const api = book.current?.pageFlip?.();
      const action = autoTurnAction({
        position: positionRef.current, faceCount: faceCountRef.current,
        ready: Boolean(api), turning: turningRef.current,
        frozen: frozenRef.current, hidden: document.hidden,
      });
      if (action === "stop") setAuto(false);
      else if (action === "next") flipNext();
    }, 3200);
    return () => window.clearInterval(timer);
  }, [auto, flipNext]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName))) return;
      if (photoPage || videoUrl) {
        if (e.key === "Escape") {
          setPhotoPage(null);
          setVideoUrl(null);
        }
        return;
      }
      if (e.key === "ArrowRight") flipNext();
      if (e.key === "ArrowLeft") flipPrev();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [flipNext, flipPrev, photoPage, videoUrl]);

  // The music plays in a loop while the book is open and the sound is on.
  useEffect(() => {
    if (!musicUrl) return;
    const audio = new Audio(musicUrl);
    audio.loop = true;
    audio.volume = musicVolumeRef.current;
    music.current = audio;
    return () => {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      music.current = null;
    };
  }, [musicUrl]);

  useEffect(() => {
    const audio = music.current;
    if (!audio) return;
    audio.volume = musicVolume;
  }, [musicVolume, musicUrl]);

  useEffect(() => {
    const audio = music.current;
    if (!audio) return;
    if (musicOn && !videoUrl) void audio.play().catch(() => setMusicOn(false));
    else audio.pause();
  }, [musicOn, musicUrl, videoUrl]);

  // A page video always takes the sound: the music waits and then continues
  // from exactly the same moment, unless it was switched off by hand.
  useEffect(() => {
    const onPlay = (e: Event) => {
      if (!(e.target instanceof HTMLVideoElement)) return;
      music.current?.pause();
    };
    const onStop = (e: Event) => {
      if (!(e.target instanceof HTMLVideoElement)) return;
      if (!musicOnRef.current) return;
      void music.current?.play().catch(() => undefined);
    };
    document.addEventListener("play", onPlay, true);
    document.addEventListener("pause", onStop, true);
    document.addEventListener("ended", onStop, true);
    return () => {
      document.removeEventListener("play", onPlay, true);
      document.removeEventListener("pause", onStop, true);
      document.removeEventListener("ended", onStop, true);
    };
  }, []);

  // Closing the enlarged video also gives the sound back to the music.
  useEffect(() => {
    if (videoUrl || !musicOnRef.current) return;
    void music.current?.play().catch(() => undefined);
  }, [videoUrl]);

  const openPhotos = useCallback((page: MemoryBookPage) => {
    setVideoUrl(null); setPhotoPage(page);
  }, []);
  const openVideo = useCallback((url: string) => {
    setPhotoPage(null); setMediaError(false); setVideoUrl(url);
  }, []);
  // react-pageflip rebuilds its page collection when children change. Control
  // state must NEVER recreate those children during an in-flight animation.
  const renderedFaces = useMemo(() => faces.map((face, i) => (
    <div key={i} className="mb-book-page bg-card" data-face-index={i}
      data-density={i === 0 || i === faces.length - 1 ? "hard" : "soft"}>
      <div className="relative h-full w-full overflow-hidden">
        <BookFace face={face} coverUrl={coverUrl} backCoverUrl={backCoverUrl}
          leafBackgroundUrl={leafBackgroundUrl} photos={photos} videos={videos}
          library={library} onOpenPhotos={openPhotos} onOpenVideo={openVideo}
          onTurn={turn} onCancelTurn={settleBook} frozen={false} />
        {/* One AI disclosure for the whole composed page; its parts carry no icon of their own.
            The mark colours itself from the picture under it and keeps that state to itself,
            so it never rebuilds the pages while a leaf is turning. */}
        {(() => {
          if (face.kind === "blank") return null;
          const number = face.kind === "cover" ? 0 : face.kind === "back" ? -1 : face.number;
          if (!aiPages.has(number)) return null;
          const layers = pageMarkLayers({
            page: face.page,
            backgroundUrl: face.kind === "cover" ? coverUrl : face.kind === "back" ? backCoverUrl : (face.page.backgroundUrl ?? leafBackgroundUrl ?? null),
            photoUrl: (id) => photos.find((p) => p.id === id)?.url ?? null,
            videoUrl: (id) => videos.find((v) => v.id === id)?.url ?? null,
            decorationUrl: (id) => library.find((d) => d.id === id)?.url ?? null,
            decorationIsDrawing: (id) => library.find((d) => d.id === id)?.fileType === "svg",
          });
          return <AiPageMark layers={layers} aspect={BOOK_PAGE_ASPECT} stored={aiTones?.[String(number)] ?? null} fallback={pageMarkFallback(layers)} style={aiStyle} />;
        })()}
        <span aria-hidden className={`mb-page-shade pointer-events-none absolute inset-y-0 w-6 ${i % 2 === 0 ? "left-0" : "right-0 rotate-180"}`} />
      </div>
    </div>
  )), [faces, coverUrl, backCoverUrl, leafBackgroundUrl, photos, videos, library, openPhotos, openVideo, turn, settleBook, lang, aiPages, aiTones, aiStyle]);

  // The page is limited by the free width and, just as strictly, by the free
  // height, so the whole book always stays inside the screen.
  const pageWidth = viewerPageWidth(width, availableHeight, isMobile);
  // Only the committed layout reaches the engine; it is updated while no
  // leaf is moving (a scrollbar appearing during a turn must not rebuild it).
  const [layout, setLayout] = useState({ mobile: isMobile, pageWidth });
  useEffect(() => {
    if (turningRef.current) return;
    if (layout.mobile === isMobile && layout.pageWidth === pageWidth) return;
    setLayout({ mobile: isMobile, pageWidth });
  }, [isMobile, pageWidth, layout, idleTick]);
  const pageHeight = Math.round((layout.pageWidth * 4) / 3);

  const current = faces[position] ?? null;
  // A closed book shows the cover alone, centered; the open book is a
  // two-page spread, so the whole block slides half a page sideways.
  const closed = !layout.mobile && position === 0;
  const finished = !layout.mobile && position >= faces.length - 1;
  const shift = closed ? -layout.pageWidth / 2 : finished ? layout.pageWidth / 2 : 0;

  return (
    <>
      <div
        ref={wrapper}
        className={`mb-book mx-auto w-full max-w-5xl select-none [overflow-x:clip] ${frozen ? "pointer-events-none" : ""}`}
      >
        {Flip && width > 0 ? (
          <div
            className="transition-transform duration-500 ease-out"
            style={{ transform: `translateX(${shift}px)` }}
          >
            <Flip
              key={`${layout.mobile ? "one" : "two"}-${layout.pageWidth}-${order.join("-")}`}
              ref={book as never}
              className="mx-auto"
              style={{}}
              width={layout.pageWidth}
              height={pageHeight}
              size="fixed"
              minWidth={220}
              maxWidth={600}
              minHeight={290}
              maxHeight={900}
              showCover
              usePortrait={layout.mobile}
              mobileScrollSupport
              swipeDistance={20}
              useMouseEvents
              drawShadow
              maxShadowOpacity={0.5}
              flippingTime={800}
              startPage={viewerStartPage(positionRef.current, faces.length, layout.mobile)}
              onChangeState={(e: { data: string }) => {
                const turning = e.data !== "read";
                turningRef.current = turning;
                if (!turning) setIdleTick((n) => n + 1);
              }}
              onFlip={(e: { data: number }) => {
                positionRef.current = e.data;
                setPosition(e.data);
                if (e.data >= faceCountRef.current - 1) setAuto(false);
              }}
            >
              {renderedFaces}
            </Flip>
          </div>
        ) : (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            {t("mbpv_loading")}
          </p>
        )}

        {readerError ? <p role="alert" className="mt-3 text-center text-sm text-destructive">
          {t("mbpv_reader_error")}
          <Button variant="outline" className="ml-2" onClick={() => { setReaderError(false); setLoadVersion(v => v + 1); }}>{t("mbpv_retry")}</Button>
        </p> : null}
        <div ref={controls} className="mb-reader-controls mt-4 flex flex-wrap items-center justify-center gap-2">
          <Button variant="outline" size="sm" disabled={position === 0} onClick={flipPrev}>
            <ChevronLeft className="mr-1 h-4 w-4" aria-hidden />
            {t("mbpv_prev")}
          </Button>
          <span className="text-sm text-muted-foreground">
            {current?.kind === "cover"
              ? t("mbpv_cover")
              : current?.kind === "back"
                ? t("mbpv_back_cover")
                : current?.kind === "page"
                  ? fill(t("mbpv_page"), { n: current.number })
                  : t("mbpv_end")}
          </span>
          <Button variant="outline" size="sm" disabled={position >= faces.length - 1} onClick={flipNext}>
            {t("mbpv_next")}
            <ChevronRight className="ml-1 h-4 w-4" aria-hidden />
          </Button>
          <Button variant="secondary" size="sm" aria-pressed={auto} disabled={position >= faces.length - 1} onClick={() => setAuto((v) => !v)}>
            {auto ? (
              <>
                <Pause className="mr-1 h-4 w-4" aria-hidden />
                {t("mbpv_auto_pause")}
              </>
            ) : (
              <>
                <Play className="mr-1 h-4 w-4" aria-hidden />
                {t("mbpv_auto_play")}
              </>
            )}
          </Button>
          {position > 0 ? (
            <Button variant="default" size="sm" onClick={restart}>
              <RotateCcw className="mr-1 h-4 w-4" aria-hidden />
              {t("mbpv_restart")}
            </Button>
          ) : null}

          {musicUrl ? (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const next = !musicOn;
                  if (next && !videoUrl) void music.current?.play().catch(() => setMusicOn(false));
                  setMusicOn(next);
                  onMusicEnabledChange?.(next);
                }}
              >
                {musicOn ? t("mbpv_music_on") : t("mbpv_music_off")}
              </Button>
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                {t("mbpv_music_volume")}
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(musicVolume * 100)}
                  onChange={(e) => setMusicVolume(Number(e.target.value) / 100)}
                  onPointerUp={() => onMusicVolumeChange?.(musicVolume)}
                  className="h-11 w-28 cursor-pointer"
                  aria-label={t("mbpv_music_volume")}
                />
              </label>
            </>
          ) : null}
        </div>
      </div>

      {/* Full-screen photo frame: the whole composition, exactly as arranged. */}
      {photoPage ? (
        <div
          ref={overlay}
          className="fixed inset-0 z-50 flex items-center justify-center bg-background/95 p-4"
          onClick={() => setPhotoPage(null)}
        >
          <Button
            type="button" size="icon" variant="outline"
            aria-label={t("mbpv_close")}
            className="absolute right-4 top-4 z-10 flex h-11 w-11 items-center justify-center rounded-full border border-border bg-card text-foreground shadow-lg"
            onClick={(e) => {
              e.stopPropagation();
              setPhotoPage(null);
            }}
          >
            <X className="h-6 w-6" aria-hidden />
          </Button>
          <div className="mb-photo-overlay relative w-full max-w-3xl" onClick={(e) => e.stopPropagation()}>
            <div
              className="relative w-full overflow-hidden rounded-2xl bg-card"
              style={{ aspectRatio: "3 / 4", containerType: "inline-size" }}
            >
              <PhotoComposition
                layoutId={photoPage.layout}
                slots={photoPage.slots}
                frame={clampFrame(photoPage.frame)}
                photos={photos}
              />
            </div>
            <Button className="mt-4 w-full" variant="outline" onClick={() => setPhotoPage(null)}>
              <X className="mr-1 h-4 w-4" aria-hidden />
              {t("mbpv_close")}
            </Button>
          </div>
        </div>
      ) : null}

      {/* Full-screen video: the prepared video itself is never changed. */}
      {videoUrl ? (
        <div
          ref={photoPage ? undefined : overlay}
          className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-foreground/95 p-4"
        >
          <Button
            type="button" size="icon" variant="outline"
            aria-label={t("mbpv_close")}
            className="absolute right-4 top-4 z-10 flex h-11 w-11 items-center justify-center rounded-full border border-background/30 bg-foreground/70 text-background shadow-lg"
            onClick={() => setVideoUrl(null)}
          >
            <X className="h-6 w-6" aria-hidden />
          </Button>
          <video
            src={videoUrl}
            controls
            autoPlay
            onError={() => setMediaError(true)}
            playsInline
            className="max-h-[70dvh] w-full max-w-4xl rounded-xl bg-foreground"
          />
          {mediaError ? <p role="alert" className="text-center text-sm text-background">{t("mbpv_media_error")}</p> : null}
          <Button variant="secondary" onClick={() => setVideoUrl(null)}>
            <X className="mr-1 h-4 w-4" aria-hidden />
            {t("mbpv_close")}
          </Button>
        </div>
      ) : null}
    </>
  );
}

/** A page slot the customer never filled still exists inside its leaf. */
function emptyLike(pageIndex: number): MemoryBookPage {
  return {
    pageIndex,
    content: "empty",
    layout: null,
    slots: [],
    frame: clampFrame(null),
    text: "",
    textDesign: clampTextDesign(null),
    videoMaterialId: null,
    videoFrame: clampVideoFrame(null),
    decorations: [],
  };
}
