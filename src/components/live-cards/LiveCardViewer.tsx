import { useEffect, useRef, useState } from "react";
import { Download, Loader2, Send, Volume2, VolumeX, X } from "lucide-react";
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
  const videoRef = useRef<HTMLVideoElement>(null);
  // Browsers only allow automatic playback without sound, so the video starts
  // muted and this state always mirrors what the player is really doing.
  const [muted, setMuted] = useState(true);
  // null = not known yet; false = the file really carries no audio track.
  const [hasAudio, setHasAudio] = useState<boolean | null>(null);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    setMuted(true);
    setHasAudio(null);
    type AudioHints = { audioTracks?: { length: number }; mozHasAudio?: boolean; webkitAudioDecodedByteCount?: number };
    const sync = () => setMuted(v.muted || v.volume === 0);
    const detect = () => {
      const h = v as unknown as AudioHints;
      if (h.audioTracks) setHasAudio(h.audioTracks.length > 0);
      else if (typeof h.mozHasAudio === "boolean") setHasAudio(h.mozHasAudio);
      else if (typeof h.webkitAudioDecodedByteCount === "number") {
        if (h.webkitAudioDecodedByteCount > 0) setHasAudio(true);
        // Silence is concluded only after real playback with sound switched on.
        else if (!v.muted && v.currentTime > 1.5) setHasAudio(false);
      }
    };
    sync();
    v.addEventListener("volumechange", sync);
    v.addEventListener("loadeddata", detect);
    v.addEventListener("timeupdate", detect);
    return () => {
      v.removeEventListener("volumechange", sync);
      v.removeEventListener("loadeddata", detect);
      v.removeEventListener("timeupdate", detect);
    };
  }, [videoUrl]);

  /** One press switches sound on or off; the press itself is what the browser requires. */
  function toggleSound() {
    const v = videoRef.current;
    if (!v) return;
    if (v.muted || v.volume === 0) {
      v.muted = false;
      if (v.volume === 0) v.volume = 1;
      void v.play().catch(() => undefined);
    } else {
      v.muted = true;
    }
    setMuted(v.muted);
  }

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
            ref={videoRef}
            src={videoUrl}
            controls
            autoPlay
            loop
            muted
            playsInline
            className="max-h-[70vh] w-full rounded-2xl bg-black object-contain"
          />
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-3" data-testid="live-viewer-sound">
          {hasAudio === false ? (
            <p role="status" className="inline-flex min-h-11 items-center gap-2 rounded-full border border-border/60 px-4 text-sm text-muted-foreground">
              <VolumeX className="h-4 w-4 shrink-0" />
              {t("llc_no_sound")}
            </p>
          ) : (
            <>
              <button
                type="button"
                onClick={toggleSound}
                aria-pressed={!muted}
                className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-5 py-2.5 text-sm font-semibold transition focus-visible:ring-3 focus-visible:ring-ring ${
                  muted
                    ? "border-primary bg-primary text-primary-foreground shadow-warm"
                    : "border-border/60 bg-background text-foreground hover:bg-secondary"
                }`}
              >
                {muted ? <VolumeX className="h-5 w-5 shrink-0" /> : <Volume2 className="h-5 w-5 shrink-0" />}
                {muted ? t("llc_sound_on") : t("llc_sound_off")}
              </button>
              <p role="status" aria-live="polite" className="min-w-0 flex-1 text-xs text-muted-foreground">
                {muted ? t("llc_sound_muted_hint") : t("llc_sound_playing")}
              </p>
            </>
          )}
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
