// The website's decorative theme: a background and noninteractive ornaments.
// It is purely decorative — hidden from screen readers, never receives clicks
// or touches, and reserves no space, so it cannot move or block the page.
import { useEffect, useSyncExternalStore, type CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { loadSiteDesign } from "@/lib/site-design/site-design.functions";
import {
  SITE_DESIGN_PREVIEW_MESSAGE, SITE_DESIGN_PREVIEW_READY, readSiteDesignPreview, siteDesignLocationOf,
  type SiteDesignPublic, type ThemeDesign,
} from "@/lib/site-design/model";

type Device = "desktop" | "mobile";

/** Which screens an element appears on, as classes (the site) — the frame decides in code instead. */
const visibility = (desktop: boolean, mobile: boolean): string | null =>
  desktop && mobile ? "" : desktop ? "hidden md:block" : mobile ? "md:hidden" : null;

/**
 * Draws one design. `frame` = inside a preview box showing one device;
 * otherwise it covers the browser window. Positions and sizes are percentages
 * of the box, so the preview and the site use the same numbers.
 */
export function DesignLayers({ design, urls, backgroundUrl, animations, frame }: {
  design: ThemeDesign; urls: Record<string, string>; backgroundUrl: string | null; animations: boolean; frame?: Device;
}) {
  const backgroundShown = frame ? (frame === "desktop" ? design.backgroundDesktop : design.backgroundMobile) : true;
  const backgroundClass = frame ? "" : visibility(design.backgroundDesktop, design.backgroundMobile);
  const hasBackground = (design.backgroundColor || backgroundUrl) && backgroundShown && backgroundClass !== null;
  return (
    <>
      {hasBackground && (
        <div
          aria-hidden="true"
          className={`pointer-events-none inset-0 ${frame ? "absolute" : "fixed -z-10"} ${backgroundClass ?? ""}`}
          style={{
            backgroundColor: design.backgroundColor ?? undefined,
            backgroundImage: backgroundUrl ? `url("${backgroundUrl}")` : undefined,
            backgroundSize: design.backgroundFit === "tile" ? "auto" : "cover",
            backgroundRepeat: design.backgroundFit === "tile" ? "repeat" : "no-repeat",
            backgroundPosition: "center",
            opacity: design.backgroundOpacity,
            filter: `brightness(${design.backgroundBrightness}) contrast(${design.backgroundContrast})`,
          }}
        />
      )}
      <div aria-hidden="true" className={`pointer-events-none inset-0 overflow-hidden ${frame ? "absolute" : "fixed z-30"}`}>
        {design.layers.map((layer) => {
          const url = urls[layer.decorationId];
          if (!url) return null;
          if (frame && !layer[frame]) return null;
          const shown = frame ? "" : visibility(layer.desktop, layer.mobile);
          if (shown === null) return null;
          const style: CSSProperties & Record<string, string | number> = {
            left: `${layer.x}%`, top: `${layer.y}%`, opacity: layer.opacity,
            transform: `translate(-50%, -50%) rotate(${layer.rotation}deg) scaleX(${layer.flip ? -1 : 1})`,
          };
          if (frame) style.width = `${frame === "mobile" ? layer.size * layer.mobileScale : layer.size}%`;
          else {
            style["--sd-w"] = `${layer.size}%`;
            style["--sd-wm"] = `${layer.size * layer.mobileScale}%`;
          }
          return (
            <div key={layer.id} className={`absolute ${frame ? "" : "w-(--sd-wm) md:w-(--sd-w)"} ${shown}`} style={style}>
              <img
                src={url} alt="" draggable={false} decoding="async"
                className={`block w-full select-none ${animations && layer.animation !== "none" ? `pj-sd-${layer.animation}` : ""}`}
                onError={(e) => { e.currentTarget.style.visibility = "hidden"; }}
              />
            </div>
          );
        })}
      </div>
    </>
  );
}

// ---- Studio preview ---------------------------------------------------------------
// When this page is shown inside the admin studio's preview frame, the studio
// (same site, the direct parent window) may hand over a draft to draw instead
// of the theme on air. It lives only in this frame's memory: nothing is
// stored, published or shown to anyone else, and a page opened normally never
// listens. The same page rules below still decide where anything appears.
let previewDesign: SiteDesignPublic | null = null;
const previewListeners = new Set<() => void>();
const subscribePreview = (listener: () => void) => { previewListeners.add(listener); return () => { previewListeners.delete(listener); }; };
const readPreview = () => previewDesign;
const noPreview = () => null;

function useStudioPreview(): SiteDesignPublic | null {
  useEffect(() => {
    if (window.parent === window) return;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== window.parent) return;
      const message = event.data as { type?: unknown; payload?: unknown } | null;
      if (!message || message.type !== SITE_DESIGN_PREVIEW_MESSAGE) return;
      previewDesign = readSiteDesignPreview(message.payload);
      previewListeners.forEach((listener) => listener());
    };
    window.addEventListener("message", onMessage);
    // Delivered only to a parent on this same site; any other parent never receives it.
    try { window.parent.postMessage({ type: SITE_DESIGN_PREVIEW_READY }, window.location.origin); } catch { /* not in the studio */ }
    return () => window.removeEventListener("message", onMessage);
  }, []);
  return useSyncExternalStore(subscribePreview, readPreview, noPreview);
}

/** Mounted by the public and cabinet layouts; shows the theme on air on the pages that may carry it. */
export function SiteDesignLayer() {
  const preview = useStudioPreview();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const place = siteDesignLocationOf(pathname);
  const load = useServerFn(loadSiteDesign);
  const { data: live } = useQuery({
    queryKey: ["site-design"],
    queryFn: () => load(),
    enabled: place !== null,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const data = preview ?? live;
  const shown = Boolean(data && place && (place === "home" ? data.showHome : place === "info" ? data.showInfo : data.showCabinet));
  // While a theme background is on this page, the page's own full-width
  // section backgrounds (marked pj-theme-section) use the theme's adjustable
  // veil, and only explicitly marked direct text changes colour. The marks are
  // removed with the layer, so editors, payment, viewers, admin pages and the
  // standard look never get them.
  const design = shown ? data?.design : undefined;
  const veil = design && (design.backgroundColor || data?.backgroundUrl)
    ? [design.backgroundDesktop ? "desktop" : "", design.backgroundMobile ? "mobile" : ""].filter(Boolean).join(" ")
    : "";
  const overlay = `${Math.round((design?.sectionOverlay ?? 0) * 100)}%`;
  const sectionText = design?.sectionText ?? "dark";
  useEffect(() => {
    if (!veil) return;
    const root = document.documentElement;
    root.setAttribute("data-site-theme", veil);
    root.setAttribute("data-site-theme-text", sectionText);
    root.style.setProperty("--pj-theme-section-overlay", overlay);
    return () => {
      root.removeAttribute("data-site-theme");
      root.removeAttribute("data-site-theme-text");
      root.style.removeProperty("--pj-theme-section-overlay");
    };
  }, [veil, overlay, sectionText]);
  if (!data || !shown) return null;
  return <DesignLayers design={data.design} urls={data.urls} backgroundUrl={data.backgroundUrl} animations={data.animations} />;
}
