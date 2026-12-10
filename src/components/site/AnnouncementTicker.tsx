import { useEffect, useRef, useState, type MouseEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Pause, Play, X } from "lucide-react";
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
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    try {
      setDismissed(window.sessionStorage.getItem(DISMISS_KEY) === "1");
    } catch {
      setDismissed(false);
    }
  }, []);

  if (!location || !data || !tickerShownAt(data.settings, location)) return null;
  if (dismissed && data.settings.allowDismiss) return null;
  const lines = tickerLines(data.messages, lang, data.settings.fallbackLanguage);
  if (lines.length === 0) return null;
  const dismiss = () => {
    setDismissed(true);
    try {
      window.sessionStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // Private browsing: hidden until the page is reloaded.
    }
  };
  return <TickerBar settings={data.settings} lines={lines} lang={lang} {...(data.settings.allowDismiss ? { onDismiss: dismiss } : {})} />;
}

/** The bar itself; the admin page renders the same component as its preview. */
export function TickerBar({ settings, lines, lang, onDismiss }: { settings: Display; lines: Line[]; lang: Lang; onDismiss?: () => void }) {
  const router = useRouter();
  const viewport = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [paused, setPaused] = useState(false);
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
    const measure = () => setSize({ viewport: box.clientWidth, list: items.scrollWidth });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    observer.observe(items);
    return () => observer.disconnect();
  }, [still, lines, settings.spacing, settings.icon]);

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
  const control = "grid h-7 w-7 shrink-0 place-items-center rounded-full opacity-80 transition hover:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-current";

  return (
    <section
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
          <div className="pj-ticker-track flex w-max" style={{ animationDuration: `${seconds}s`, ...(paused ? { animationPlayState: "paused" } : {}) }}>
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
        <button type="button" className={control} onClick={() => setPaused((v) => !v)} aria-label={tickerLabel(lang, paused ? "resume" : "pause")} title={tickerLabel(lang, paused ? "resume" : "pause")}>
          {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
        </button>
      )}
      {onDismiss && (
        <button type="button" className={control} onClick={onDismiss} aria-label={tickerLabel(lang, "close")} title={tickerLabel(lang, "close")}>
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </section>
  );
}
