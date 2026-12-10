import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent, type RefObject } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Megaphone, Pause, Play, X } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { Lang } from "@/lib/i18n/types";
import { loadAnnouncementTicker } from "@/lib/announcement-ticker/ticker.functions";
import {
  effectiveTickerText,
  tickerLinkProblem,
  tickerLocationOf,
  tickerShownAt,
  type TickerPublicItem,
  type TickerSettings,
} from "@/lib/announcement-ticker/model";
import { tickerLabel } from "@/lib/announcement-ticker/public-i18n";

const DISMISS_KEY = "pj_ticker_dismissed";
const PAUSE_KEY = "pj_ticker_paused";
const SPEED = { slow: 40, normal: 70, fast: 110 } as const; // pixels per second
const GAP = { narrow: "2rem", normal: "4rem", wide: "7rem" } as const;

type Display = Omit<TickerSettings, "enabled" | "showPublic" | "showCabinet" | "showResults">;
type Line = { id: string; text: string; link: string | null };

/** The lines one visitor reads: their language or the fallback, never an empty one. */
export function tickerLines(messages: TickerPublicItem[], lang: Lang, fallback: Lang): Line[] {
  return messages
    .map((m) => ({ id: m.id, text: effectiveTickerText(m.texts, lang, fallback), link: m.link }))
    .filter((line) => line.text.length > 0);
}

// ---- One visitor's own display choices ---------------------------------------
// Paused and hidden live in this browser tab's session only: nothing is sent to
// the server, so a visitor can never change what other visitors see, and the
// administrators' global switch stays the only thing that turns the ticker off.
// The store outlives the layouts, which remount the ticker on every navigation.

type Prefs = { hidden: boolean; paused: boolean };
const SERVER_PREFS: Prefs = { hidden: false, paused: false };
let prefs: Prefs = SERVER_PREFS;
let prefsRead = false;
const prefListeners = new Set<() => void>();

function browserPrefs(): Prefs {
  if (!prefsRead) {
    prefsRead = true;
    try {
      const store = window.sessionStorage;
      prefs = { hidden: store.getItem(DISMISS_KEY) === "1", paused: store.getItem(PAUSE_KEY) === "1" };
    } catch {
      // Private browsing: the choice lasts until the page is reloaded.
    }
  }
  return prefs;
}

function setPref(key: keyof Prefs, value: boolean) {
  prefs = { ...browserPrefs(), [key]: value };
  try {
    const name = key === "hidden" ? DISMISS_KEY : PAUSE_KEY;
    if (value) window.sessionStorage.setItem(name, "1");
    else window.sessionStorage.removeItem(name);
  } catch {
    // Kept in memory only.
  }
  prefListeners.forEach((notify) => notify());
}

const subscribePrefs = (notify: () => void) => {
  prefListeners.add(notify);
  return () => { prefListeners.delete(notify); };
};

/**
 * Site and cabinet ticker. It decides by the current page whether it may
 * appear at all, so the two layouts that mount it never show it over
 * editors, viewers, payment or admin pages, and never twice.
 */
export function AnnouncementTicker() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const location = tickerLocationOf(pathname);
  const { lang } = useI18n();
  const load = useServerFn(loadAnnouncementTicker);
  const { data } = useQuery({
    queryKey: ["announcement-ticker"],
    queryFn: () => load(),
    enabled: location !== null,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const own = useSyncExternalStore(subscribePrefs, browserPrefs, () => SERVER_PREFS);
  const lines = useMemo(
    () => (data ? tickerLines(data.messages, lang, data.settings.fallbackLanguage) : []),
    [data, lang],
  );
  // After the visitor's own Hide or Show, the keyboard focus follows to the control that replaced the pressed one.
  const focusNext = useRef(false);
  const showButton = useRef<HTMLButtonElement>(null);
  const bar = useRef<HTMLElement>(null);
  const hidden = own.hidden && Boolean(data?.settings.allowDismiss);
  useEffect(() => {
    if (!focusNext.current) return;
    focusNext.current = false;
    if (hidden) showButton.current?.focus();
    else bar.current?.querySelector<HTMLButtonElement>("button[data-ticker-hide]")?.focus();
  }, [hidden]);

  // Nothing is offered where the ticker may not appear: an excluded page, a group the
  // administrators switched off, a globally disabled ticker, or no published message.
  if (!location || !data || !tickerShownAt(data.settings, location) || lines.length === 0) return null;
  const toggle = (value: boolean) => {
    focusNext.current = true;
    setPref("hidden", value);
  };
  if (hidden) {
    return (
      <div className="flex w-full justify-end px-2 py-0.5">
        <button
          ref={showButton}
          type="button"
          onClick={() => toggle(false)}
          className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border/60 bg-background/80 px-3 text-xs text-muted-foreground transition hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring sm:h-7"
        >
          <Megaphone className="h-3.5 w-3.5" aria-hidden="true" />
          {tickerLabel(lang, "show")}
        </button>
      </div>
    );
  }
  return (
    <TickerBar
      barRef={bar}
      settings={data.settings}
      lines={lines}
      lang={lang}
      paused={own.paused}
      onPausedChange={(value) => setPref("paused", value)}
      {...(data.settings.allowDismiss ? { onDismiss: () => toggle(true) } : {})}
    />
  );
}

/** The bar itself; the admin page renders the same component as its preview. */
export function TickerBar({ settings, lines, lang, onDismiss, paused: pausedProp, onPausedChange, barRef }: {
  settings: Display; lines: Line[]; lang: Lang; onDismiss?: () => void;
  /** The site passes the visitor's stored choice; a preview keeps its own. */
  paused?: boolean; onPausedChange?: (paused: boolean) => void; barRef?: RefObject<HTMLElement | null>;
}) {
  const router = useRouter();
  const viewport = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [ownPaused, setOwnPaused] = useState(false);
  // Paused is plain state rendered as the animation's play state: one press stops, the next continues.
  const paused = pausedProp ?? ownPaused;
  const setPaused = (value: boolean) => (onPausedChange ? onPausedChange(value) : setOwnPaused(value));
  // The measured widths depend on what is written, not on the array the parent happened to build.
  const written = lines.map((line) => `${line.id}\u0000${line.text}`).join("\u0001");
  const [still, setStill] = useState(false);
  const [size, setSize] = useState({ viewport: 0, list: 0 });

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => setStill(query.matches);
    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, []);

  useEffect(() => {
    const box = viewport.current;
    const items = list.current;
    if (!box || !items || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const next = { viewport: box.clientWidth, list: items.scrollWidth };
      setSize((prev) => (prev.viewport === next.viewport && prev.list === next.list ? prev : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    observer.observe(items);
    return () => observer.disconnect();
  }, [still, written, settings.spacing, settings.icon]);

  const follow = (event: MouseEvent<HTMLAnchorElement>, link: string) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    router.history.push(link);
  };
  const gap = GAP[settings.spacing];
  const content = (line: Line, focusable: boolean) => (
    <>
      {settings.icon && <span aria-hidden="true" className="mr-2">{settings.icon}</span>}
      {line.link && !tickerLinkProblem(line.link) ? (
        <a
          href={line.link}
          onClick={(event) => follow(event, line.link!)}
          {...(focusable ? {} : { tabIndex: -1 })}
          className="underline decoration-current/50 underline-offset-2 hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current"
        >
          {line.text}
        </a>
      ) : line.text}
    </>
  );
  const item = (line: Line, focusable: boolean) => (
    <li key={line.id} className="shrink-0 whitespace-nowrap">{content(line, focusable)}</li>
  );
  const pad = settings.height === "regular" ? "py-2 text-sm" : "py-1 text-xs sm:text-sm";
  const seconds = Math.max(8, Math.max(size.list, size.viewport) / SPEED[settings.speed]);
  const control = "inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-1 rounded-full px-1.5 text-xs font-medium transition hover:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-current sm:h-7 sm:px-2.5";
  const word = "hidden sm:inline";

  return (
    <section
      ref={barRef}
      aria-label={tickerLabel(lang, "label")}
      className={`pj-ticker flex w-full items-center gap-1 overflow-hidden px-2 ${pad}`}
      style={{ backgroundColor: settings.backgroundColor, color: settings.textColor }}
    >
      <div ref={viewport} className="min-w-0 flex-1 overflow-hidden">
        {still ? (
          // Reduced motion: every message is readable without movement.
          <ul className="flex flex-wrap px-2" style={{ columnGap: gap, rowGap: "0.25rem" }}>
            {lines.map((line) => <li key={line.id} className="min-w-0 break-words">{content(line, true)}</li>)}
          </ul>
        ) : (
          <div className="pj-ticker-track flex w-max" style={{ animationDuration: `${seconds}s`, animationPlayState: paused ? "paused" : "running" }}>
            <ul ref={list} className="flex shrink-0" style={{ gap, paddingRight: gap, minWidth: size.viewport || undefined }}>
              {lines.map((line) => item(line, true))}
            </ul>
            <ul aria-hidden="true" className="flex shrink-0" style={{ gap, paddingRight: gap, minWidth: size.viewport || undefined }}>
              {lines.map((line) => item(line, false))}
            </ul>
          </div>
        )}
      </div>
      {!still && (
        <button
          type="button"
          className={`${control} ${paused ? "opacity-100 ring-1 ring-current" : "opacity-80"}`}
          onClick={() => setPaused(!paused)}
          aria-pressed={paused}
          aria-label={tickerLabel(lang, paused ? "resume" : "pause")}
          title={tickerLabel(lang, paused ? "resume" : "pause")}
        >
          {paused ? <Play className="h-3.5 w-3.5" aria-hidden="true" /> : <Pause className="h-3.5 w-3.5" aria-hidden="true" />}
          <span className={word}>{tickerLabel(lang, paused ? "resume" : "pause")}</span>
        </button>
      )}
      {onDismiss && (
        <button type="button" data-ticker-hide className={`${control} opacity-80`} onClick={onDismiss} aria-label={tickerLabel(lang, "close")} title={tickerLabel(lang, "close")}>
          <X className="h-3.5 w-3.5" aria-hidden="true" />
          <span className={word}>{tickerLabel(lang, "close")}</span>
        </button>
      )}
    </section>
  );
}
