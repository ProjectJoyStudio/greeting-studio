// The visible AI disclosure over an editor preview. A preview shows the original working file,
// which is never marked (a marked file is never editing material), so the icon is laid over the
// picture here instead: the official European Commission icon, 50% variant, bottom-right — the
// same mark the released file carries. Shown only when the server says the item will carry it.
import { euAiIconSvg, pickIconTone, type IconTone } from "@/lib/content-marking/icon";

export function AiPreviewMark({ tone = "white" }: { tone?: IconTone }) {
  return (
    <img
      src={`data:image/svg+xml;utf8,${encodeURIComponent(euAiIconSvg(tone))}`}
      alt="AI"
      draggable={false}
      className="pointer-events-none absolute select-none"
      style={{ right: "2.5%", bottom: "2.5%", width: "max(7%, 28px)", aspectRatio: "1 / 1" }}
    />
  );
}

/** Black or white for the bottom-right corner of a loaded picture; white when its pixels cannot be read. */
export function previewMarkTone(image: HTMLImageElement): IconTone {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 24;
    canvas.height = 24;
    const ctx = canvas.getContext("2d");
    if (!ctx || !image.naturalWidth || !image.naturalHeight) return "white";
    const w = image.naturalWidth * 0.12;
    const h = image.naturalHeight * 0.12;
    ctx.drawImage(image, image.naturalWidth - w, image.naturalHeight - h, w, h, 0, 0, 24, 24);
    return pickIconTone(ctx.getImageData(0, 0, 24, 24).data);
  } catch {
    return "white";
  }
}
