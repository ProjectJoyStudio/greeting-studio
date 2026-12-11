// "Предпросмотр сайта": the real Project Joy pages in a frame, with one design
// handed to them instead of the theme on air. The pages run their own layout,
// header, sections and the same rules that decide where a design may appear,
// so what is shown here is what publishing would show. The design travels
// only to this frame (same site, in memory); nothing is saved or published.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  PREVIEW_TARGETS, SITE_DESIGN_PREVIEW_MESSAGE, SITE_DESIGN_PREVIEW_READY,
  type PreviewTarget, type SiteDesignSettings, type ThemeDesign,
} from "@/lib/site-design/model";
import { button, hint, primary, type T } from "./shared";

const SCREENS = { desktop: { width: 1280, height: 820 }, mobile: { width: 390, height: 780 } } as const;

export function SitePreview({ t, design, urls, backgroundUrl, settings, device }: {
  t: T; design: ThemeDesign; urls: Record<string, string>; backgroundUrl: string | null;
  settings: Pick<SiteDesignSettings, "showHome" | "showInfo" | "showCabinet" | "animations">; device: "desktop" | "mobile";
}) {
  const [target, setTarget] = useState<PreviewTarget>("home");
  const [scale, setScale] = useState(1);
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const screen = SCREENS[device];
  const path = PREVIEW_TARGETS.find((p) => p.key === target)?.path ?? "/";
  const allowed = target === "home" ? settings.showHome : target === "info" ? settings.showInfo : settings.showCabinet;

  // The page settings are passed as they are saved, so a place that is switched off shows no design here either.
  const payload = useMemo(() => ({
    design, urls, backgroundUrl, animations: settings.animations,
    showHome: settings.showHome, showInfo: settings.showInfo, showCabinet: settings.showCabinet,
  }), [design, urls, backgroundUrl, settings.animations, settings.showHome, settings.showInfo, settings.showCabinet]);
  const post = useCallback((value: unknown) => {
    try { frame.current?.contentWindow?.postMessage({ type: SITE_DESIGN_PREVIEW_MESSAGE, payload: value }, window.location.origin); } catch { /* the frame is not ready */ }
  }, []);
  // Every change in the editor reaches the page at once.
  const latest = useRef(payload);
  useEffect(() => { latest.current = payload; post(payload); }, [payload, post]);
  // The page in the frame asks for the design whenever it (re)mounts its design layer.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow) return;
      if ((event.data as { type?: unknown } | null)?.type === SITE_DESIGN_PREVIEW_READY) post(latest.current);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [post]);

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const fit = () => setScale(Math.min(1, element.clientWidth / screen.width));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, [screen.width]);

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        {PREVIEW_TARGETS.map((p) => (
          <button key={p.key} type="button" className={target === p.key ? primary : button} aria-pressed={target === p.key} onClick={() => setTarget(p.key)}>{t(`sp_${p.key}`)}</button>
        ))}
      </div>
      {!allowed && <p role="status" className="mt-2 text-xs text-amber-700 dark:text-amber-400">{t("sp_place_off")}</p>}
      <div ref={box} className="mt-3 w-full">
        <div className="mx-auto overflow-hidden rounded-xl border border-border/70 bg-background" style={{ width: screen.width * scale, height: screen.height * scale }}>
          <iframe
            key={`${target}-${device}`} ref={frame} src={path} title={t(`sp_${target}`)} onLoad={() => post(latest.current)}
            style={{ width: screen.width, height: screen.height, transform: `scale(${scale})`, transformOrigin: "0 0", border: 0, display: "block" }}
          />
        </div>
      </div>
      <p className={`${hint} mt-2`}>{t("sp_hint")}</p>
      {target === "cabinet" && <p className={`${hint} mt-1`}>{t("sp_cabinet_hint")}</p>}
    </div>
  );
}
