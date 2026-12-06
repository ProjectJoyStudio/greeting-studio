import { useEffect, useState } from "react";
import { Download, Loader2, Send, X } from "lucide-react";
import { toast } from "sonner";

import { useI18n } from "@/lib/i18n";
import { canShareFiles, fetchShareFile, shareFileName, shareMediaFile } from "@/lib/share/share-media";

/**
 * Built-in viewer for a finished live greeting card. The video never opens as a
 * standalone browser file, so closing always returns to the Project Joy page.
 * The final MP4 is the only visual source: greeting text is already burned into
 * its frames and must never be drawn again by the cabinet or sharing viewer.
 */
export function LiveCardViewer({
  videoUrl,
  title,
  onClose,
  onDelivered,
}: {
  videoUrl: string;
  title?: string | null;
  onClose: () => void;
  /** Confirmed disk-write close or supported native file handoff, never preview. */
  onDelivered?: (method: "download" | "share") => void;
}) {
  const { t, lang } = useI18n();
  const [busy, setBusy] = useState<"download" | "share" | null>(null);
  const [canFileShare, setCanFileShare] = useState(false);

  useEffect(() => {
    setCanFileShare(canShareFiles());
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function download() {
    if (busy) return;
    setBusy("download");
    try {
      // The Save dialog must be opened synchronously, before fetching.
      const picker = (window as unknown as {showSaveFilePicker?: (options:unknown)=>Promise<{createWritable:()=>Promise<{write:(b:Blob)=>Promise<void>;close:()=>Promise<void>;abort:()=>Promise<void>}>}>}).showSaveFilePicker;
      const target = picker ? await picker.call(window,{suggestedName:shareFileName(title,"mp4"),types:[{description:"MP4",accept:{"video/mp4":[".mp4"]}}]}) : null;
      const file = await fetchShareFile(videoUrl,shareFileName(title,"mp4"),"video/mp4");
      if(file.type && !/^(video\/|application\/octet-stream)/i.test(file.type))throw new Error("invalid_media");
      if(target) {
        const stream=await target.createWritable();
        try {await stream.write(file);await stream.close();} catch(e) {await stream.abort().catch(()=>undefined);throw e;}
        onDelivered?.("download");
      } else {
        // An anchor click is not evidence of a saved file. Keep legacy download
        // available, but do not start destructive retention from an unobserved save.
        const href=URL.createObjectURL(file);const a=document.createElement("a");
        a.href=href;a.download=file.name;document.body.appendChild(a);a.click();a.remove();
        setTimeout(()=>URL.revokeObjectURL(href),30_000);
        const notices={ru:"Скачивание запрошено. Этот браузер не подтверждает сохранение файла, поэтому срок хранения не запущен.",en:"Download requested. This browser cannot confirm the saved file; retention has not started.",de:"Download angefordert. Der Browser bestätigt das Speichern nicht; die Frist beginnt nicht.",uk:"Завантаження запитано. Браузер не підтверджує збереження; строк не розпочато.",fr:"Téléchargement demandé. Ce navigateur ne confirme pas l’enregistrement ; la conservation ne démarre pas.",pl:"Pobieranie rozpoczęte. Przeglądarka nie potwierdza zapisu; termin nie rozpoczął się."};
        toast.info(notices[lang]);
      }
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) toast.error(t("llc_download_failed"));
    } finally {
      setBusy(null);
    }
  }

  /**
   * Hands the finished MP4 itself to the system share sheet. Sharing is never
   * destructive: the card stays exactly where it is, whatever the outcome, and
   * can be sent again as often as the person wishes.
   */
  async function share() {
    if (busy) return;
    setBusy("share");
    try {
      const name = shareFileName(title || "live-greeting-card", "mp4");
      let file: File;
      try {
        file = await fetchShareFile(videoUrl, name, "video/mp4");
        if(file.type && !/^(video\/|application\/octet-stream)/i.test(file.type))throw new Error("invalid_media");
      } catch {
        toast.error(t("sh_failed"));
        return;
      }
      const result = await shareMediaFile({
        url: videoUrl,
        file,
        filename: name,
        mimeType: "video/mp4",
        title: title || t("llc_title"),
      });
      // Windows Web Share may resolve on opening the picker, not handoff.
      // Never classify that early resolution as a completed share.
      if (result === "shared" && !/Windows/i.test(navigator.userAgent)) onDelivered?.("share");
      if (result === "unsupported") toast.info(t("sh_unsupported"));
      else if (result === "failed") toast.error(t("sh_failed"));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-background/85 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl rounded-3xl border border-border/60 bg-card p-4 shadow-xl sm:p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between gap-4">
          <h3 className="font-display text-lg font-semibold tracking-tight">
            {title || t("llc_viewer_title")}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("llc_close")}
            className="flex h-9 w-9 items-center justify-center rounded-full border border-border/60 transition hover:bg-secondary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="relative">
          <video
            src={videoUrl}
            controls
            autoPlay
            loop
            muted
            playsInline
            className="max-h-[70vh] w-full rounded-2xl bg-black object-contain"
          />
        </div>

        <div className="mt-4 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => void download()}
            disabled={busy !== null}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-full bg-gold-gradient px-5 py-3 text-sm font-semibold text-primary-foreground shadow-warm"
          >
            {busy === "download" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            {t("llc_download")}
          </button>
          <button
            type="button"
            onClick={() => void share()}
            disabled={busy !== null}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-full border border-border/60 px-5 py-3 text-sm font-medium transition hover:border-primary/50"
          >
            {busy === "share" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            {canFileShare ? t("sh_share_video") : t("llc_send")}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center gap-2 rounded-full border border-border/60 px-5 py-3 text-sm font-medium transition hover:bg-secondary"
          >
            {t("llc_close")}
          </button>
        </div>
      </div>
    </div>
  );
}
