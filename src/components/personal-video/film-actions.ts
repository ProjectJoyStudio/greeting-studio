import { toast } from "sonner";

/** Fetches the film into the page and saves it under a name ending in ".mp4". */
export async function downloadPvgFilm(url: string, fileName: string): Promise<void> {
  const res = await fetch(url);
  if (!res.ok) throw new Error("download_failed");
  const blob = await res.blob();
  if (!blob.size) throw new Error("download_failed");
  const name = fileName.toLowerCase().endsWith(".mp4") ? fileName : `${fileName}.mp4`;
  const file = new File([blob], name, { type: "video/mp4" });
  const href = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
}

/** Hands the film to the device's own sharing. Never starts the access window. */
export async function sharePvgFilm(url: string, fileName: string, title: string, t: (k: string) => string): Promise<void> {
  try {
    const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
    const res = await fetch(url);
    if (!res.ok) throw new Error("share_failed");
    const blob = await res.blob();
    const file = new File([blob], fileName.endsWith(".mp4") ? fileName : `${fileName}.mp4`, { type: "video/mp4" });
    const data: ShareData = { files: [file], title };
    if (nav.share && (!nav.canShare || nav.canShare(data))) await nav.share(data);
    else toast.info(t("sh_unsupported"));
  } catch (err) {
    if (!(err instanceof DOMException && err.name === "AbortError")) toast.error(t("sh_failed"));
  }
}
