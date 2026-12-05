import { useEffect, useState } from "react";
import { Download, Loader2, Share2, X } from "lucide-react";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import { canShareFiles, shareMediaFile } from "@/lib/share/share-media";

/**
 * Create Card sharing: hands the finished image (artwork + greeting) to the
 * device share sheet (WhatsApp, Telegram, Viber, Messenger…). No link is sent.
 * Where files cannot be shared, the image is downloaded to attach manually.
 */
export function CardFileShareDialog({
  open,
  onClose,
  title,
  prepareFile,
  onShared,
  onDownload,
  mediaType = "image/png",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  prepareFile: () => Promise<File>;
  onShared: () => void;
  onDownload: () => void;
  mediaType?: "image/png" | "video/mp4";
}) {
  const { t } = useI18n();
  const [canFile, setCanFile] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => setCanFile(canShareFiles()), []);
  if (!open) return null;

  async function share() {
    if (busy) return;
    setBusy(true);
    try {
      let file: File;
      try {
        file = await prepareFile();
      } catch {
        toast.error(t("sh_failed"));
        return;
      }
      if (!file.size) {
        toast.error(t("sh_failed"));
        return;
      }
      const r = await shareMediaFile({ url: "", file, filename: file.name, mimeType: file.type || "image/png", title });
      if (r === "shared") onShared();
      else if (r === "unsupported") {
        setCanFile(false);
        toast.info(t("gc_share_file_fallback"));
      } else if (r === "failed") toast.error(t("sh_failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 sm:items-center" role="dialog" aria-modal="true" aria-label={t("gc_share")}>
      <div className="w-full max-w-sm space-y-4 rounded-2xl bg-background p-5 shadow-xl">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">{t("gc_share")}</h2>
          <button type="button" onClick={onClose} aria-label={t("gc_close")} className="rounded-full p-1 hover:bg-secondary">
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="text-sm text-muted-foreground">{mediaType === "video/mp4" ? "MP4" : t(canFile ? "gc_share_file_note" : "gc_share_file_fallback")}</p>
        {canFile && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void share()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-primary px-5 py-3 text-sm font-medium text-primary-foreground disabled:opacity-60"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Share2 className="h-4 w-4" />}
            {busy ? t("sh_preparing") : t(mediaType === "video/mp4" ? "sh_share_video" : "sh_share_image")}
          </button>
        )}
        <button
          type="button"
          onClick={onDownload}
          className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-border/60 px-5 py-3 text-sm hover:bg-secondary"
        >
          <Download className="h-4 w-4" />
          {t("gc_download")}
        </button>
      </div>
    </div>
  );
}
