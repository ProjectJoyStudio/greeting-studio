import { useEffect, useRef, useState } from "react";
import { AiPreviewMark, previewMarkTone } from "@/components/content-marking/AiPreviewMark";
import { DEFAULT_ICON_STYLE, SAFE_ICON_TONE, type IconStyle, type IconTone } from "@/lib/content-marking/icon";
import { flatLuminancesUnder, markBox, textMarkLayers } from "@/lib/content-marking/mark-tone";
import type { CardTextDesign } from "@/lib/greeting-card/types";

/** Shared renderer: artwork plus the greeting, exactly as the final card looks. */
export function CardPreview({
  imageUrl,
  text,
  design,
  className = "",
  alt,
  onImageError,
  aiMark = false,
  naturalAspect = false,
}: {
  imageUrl: string | null;
  text: string;
  design: CardTextDesign;
  className?: string;
  alt: string;
  onImageError?: () => void;
  /** Lays the visible AI icon over the preview (the released file carries it itself). */
  aiMark?: IconStyle | boolean;
  /** Opt-in for independent Create Card; other product previews stay unchanged. */
  naturalAspect?: boolean;
}) {
  const [tone, setTone] = useState<IconTone>(SAFE_ICON_TONE);
  const [loaded, setLoaded] = useState(0);
  const [imageAspect, setImageAspect] = useState<number | null>(null);
  const markStyle = typeof aiMark === "object" ? aiMark : DEFAULT_ICON_STYLE;
  const markLook = JSON.stringify(markStyle);
  const picture = useRef<HTMLImageElement | null>(null);
  // The icon's colour follows the picture AND the greeting text lying over it in that corner.
  const overText = JSON.stringify(text.trim() ? [text, design.x, design.y, design.width, design.fontSize, design.fontFamily, design.align, design.color, design.background, design.backgroundColor, design.backgroundOpacity] : null);
  useEffect(() => {
    const image = picture.current;
    if (!aiMark || !image || !image.complete || !image.naturalWidth) return;
    const style = JSON.parse(markLook) as IconStyle;
    // The greeting text as it is really laid out: only lines (or the plate) under the icon count.
    const place = markBox(1, image.clientWidth || null, style);
    setTone(previewMarkTone(image, style, flatLuminancesUnder(textMarkLayers(text, design, 1), place)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiMark, markLook, overText, imageUrl, loaded]);
  return (
    <div
      className={`relative aspect-square w-full overflow-hidden rounded-2xl bg-muted ${className}`}
      style={{ containerType: "inline-size", ...(naturalAspect && imageAspect ? { aspectRatio: imageAspect } : {}) }}
    >
      {imageUrl ? (
        <img
          src={imageUrl}
          alt={alt}
          className={`h-full w-full ${naturalAspect ? "object-contain" : "object-cover"} select-none [-webkit-touch-callout:none]`}
          crossOrigin="anonymous"
          onError={onImageError}
          ref={picture}
          onLoad={(e) => { if (naturalAspect && e.currentTarget.naturalHeight) setImageAspect(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight); if (aiMark) setLoaded(n => n + 1); }}
          draggable={false}
          onDragStart={(e) => e.preventDefault()}
          onContextMenu={(e) => e.preventDefault()}
        />
      ) : null}
      {text.trim() ? (
        <div
          className="absolute"
          style={{
            left: `${design.x}%`,
            top: `${design.y}%`,
            width: `${design.width}%`,
            transform: "translate(-50%, -50%)",
            textAlign: design.align,
            color: design.color,
            fontFamily: design.fontFamily,
            fontSize: `${design.fontSize}cqw`,
            lineHeight: 1.25,
            whiteSpace: "pre-wrap",
            textShadow: design.shadow ? "0 2px 10px rgba(0,0,0,0.55)" : undefined,
            background: design.background
              ? hexToRgba(design.backgroundColor, design.backgroundOpacity)
              : undefined,
            padding: design.background ? "0.6em 0.8em" : undefined,
            borderRadius: design.background ? "0.6em" : undefined,
          }}
        >
          {text}
        </div>
      ) : null}
      {aiMark && imageUrl ? <AiPreviewMark tone={tone} style={markStyle} /> : null}
    </div>
  );
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  const n = Number.parseInt(full || "000000", 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}