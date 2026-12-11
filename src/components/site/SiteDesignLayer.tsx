// The website's decorative theme: a background and noninteractive ornaments.
// It is purely decorative — hidden from screen readers, never receives clicks
// or touches, and reserves no space, so it cannot move or block the page.
import { useEffect, type CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { loadSiteDesign } from "@/lib/site-design/site-design.functions";
import { siteDesignLocationOf, type ThemeDesign } from "@/lib/site-design/model";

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

/** Mounted by the public and cabinet layouts; shows the theme on air on the pages that may carry it. */
export function SiteDesignLayer() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const place = siteDesignLocationOf(pathname);
  const load = useServerFn(loadSiteDesign);
  const { data } = useQuery({
    queryKey: ["site-design"],
    queryFn: () => load(),
    enabled: place !== null,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const shown = Boolean(data && place && (place === "home" ? data.showHome : place === "info" ? data.showInfo : data.showCabinet));
  // While a theme background is on this page, the page's own full-width
  // section backgrounds (marked pj-theme-section) turn into a light veil so
  // the background shows through. The mark is removed with the layer, so
  // editors, payment, viewers, admin pages and the standard look never get it.
  const design = shown ? data?.design : undefined;
  const veil = design && (design.backgroundColor || data?.backgroundUrl)
    ? [design.backgroundDesktop ? "desktop" : "", design.backgroundMobile ? "mobile" : ""].filter(Boolean).join(" ")
    : "";
  useEffect(() => {
    if (!veil) return;
    const root = document.documentElement;
    root.setAttribute("data-site-theme", veil);
    return () => root.removeAttribute("data-site-theme");
  }, [veil]);
  if (!data || !shown) return null;
  return <DesignLayers design={data.design} urls={data.urls} backgroundUrl={data.backgroundUrl} animations={data.animations} />;
}
