import { useEffect, useRef, useState } from "react";
import { notifyMarkingHold } from "@/components/content-marking/marking-hold";
import { Download, Loader2, Share2, X } from "lucide-react";
import { toast } from "sonner";

import { useI18n } from "@/lib/i18n";
import { downloadPvgFilm, sharePvgFilm } from "./film-actions";

/**
 * The Project Joy delivery view: the finished film, and only the three things
 * the customer needs — take it home, hand it on, or step back out. Closing the
 * view or sharing never starts the 7-day access window; only the first
 * successful server-authorized download does.
 */
export function DeliveryDialog({
  videoUrl,
  requestDownload,
  onDownloaded,
  onClose,
}: {
  videoUrl: string;
  /** Asks the server for the download link; starts the window on first use. */
  requestDownload: () => Promise<{ url: string; fileName: string } | { error: string; hold?: import("@/lib/content-marking/hold").HoldKind }>;
  onDownloaded: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState<"download" | "share" | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [onClose]);

  async function download() {
    if (busy) return;
    setBusy("download");
    try {
      const link = await requestDownload();
      if ("error" in link) {
        // A film held for its AI content marking gets its own clear message.
        if (link.hold) notifyMarkingHold(link.hold, t, () => void download());
        else toast.error(t(link.error));
        return;
      }
      await downloadPvgFilm(link.url, link.fileName);
      onDownloaded();
    } catch {
      toast.error(t("pvr_download_failed"));
    } finally {
      setBusy(null);
    }
  }

  async function share() {
    if (busy) return;
    setBusy("share");
    try {
      await sharePvgFilm(videoUrl, "project-joy-greeting.mp4", t("pvr_deliver_title"), t);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("pvr_deliver_title")}
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-background/85 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="max-h-full w-full max-w-lg overflow-y-auto rounded-3xl border border-border/60 bg-card p-5 shadow-warm">
        <div className="mb-4 flex items-center justify-between gap-3">
          <p className="min-w-0 font-display text-base font-semibold">{t("pvr_deliver_title")}</p>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label={t("pvr_close")}
            className="shrink-0 rounded-full border border-border/60 p-2 transition hover:border-primary/50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <video
          src={videoUrl}
          playsInline
          controls
          controlsList="nodownload noplaybackrate noremoteplayback"
          disablePictureInPicture
          disableRemotePlayback
          onContextMenu={(e) => e.preventDefault()}
          className="max-h-[55vh] w-full rounded-2xl bg-black"
        />

        <p className="mt-3 text-xs leading-relaxed text-muted-foreground">{t("pvd_window_note")}</p>

        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void download()}
            className="inline-flex items-center justify-center gap-2 rounded-full bg-gold-gradient px-5 py-3 text-center text-sm font-semibold text-primary-foreground shadow-warm disabled:opacity-60"
          >
            {busy === "download" ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : <Download className="h-4 w-4 shrink-0" />}
            {t("pvr_download")}
          </button>
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void share()}
            className="inline-flex items-center justify-center gap-2 rounded-full border border-primary/50 px-5 py-3 text-center text-sm font-semibold text-primary transition hover:bg-primary/10 disabled:opacity-60"
          >
            {busy === "share" ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : <Share2 className="h-4 w-4 shrink-0" />}
            {t("sh_share_video")}
          </button>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="mt-2 w-full rounded-full px-5 py-2.5 text-sm font-medium text-muted-foreground transition hover:text-foreground"
        >
          {t("pvr_close")}
        </button>
      </div>
    </div>
  );
}
