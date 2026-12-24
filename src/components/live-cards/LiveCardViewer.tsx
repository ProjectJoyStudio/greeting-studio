import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Loader2, Send, Volume2, VolumeX, X } from "lucide-react";
import { toast } from "sonner";

import { useI18n } from "@/lib/i18n";
import { canShareFiles, fetchShareFile, shareFileName, shareMediaFile } from "@/lib/share/share-media";

type Six = Record<"en" | "ru" | "uk" | "pl" | "de" | "fr", string>;
// Messages of this viewer only, in the six languages of the site.
const NOTES: Record<"requested" | "expired" | "network" | "write" | "manual" | "again", Six> = {
  requested: {
    en: "Download requested. This browser cannot confirm the saved file; retention has not started.",
    ru: "Скачивание запрошено. Этот браузер не подтверждает сохранение файла, поэтому срок хранения не запущен.",
    uk: "Завантаження запитано. Браузер не підтверджує збереження; строк не розпочато.",
    pl: "Pobieranie rozpoczęte. Przeglądarka nie potwierdza zapisu; termin nie rozpoczął się.",
    de: "Download angefordert. Der Browser bestätigt das Speichern nicht; die Frist beginnt nicht.",
    fr: "Téléchargement demandé. Ce navigateur ne confirme pas l’enregistrement ; la conservation ne démarre pas.",
  },
  expired: {
    en: "The file link is no longer valid. Close this window and open the card again. Your card is saved.",
    ru: "Ссылка на файл больше не действует. Закройте это окно и откройте открытку снова. Открытка сохранена.",
    uk: "Посилання на файл більше не діє. Закрийте це вікно й відкрийте листівку знову. Листівку збережено.",
    pl: "Link do pliku stracił ważność. Zamknij to okno i otwórz kartkę ponownie. Kartka jest zapisana.",
    de: "Der Link zur Datei ist nicht mehr gültig. Schließen Sie dieses Fenster und öffnen Sie die Karte erneut. Ihre Karte ist gespeichert.",
    fr: "Le lien du fichier n’est plus valide. Fermez cette fenêtre et rouvrez la carte. Votre carte est enregistrée.",
  },
  network: {
    en: "The file could not be loaded. Check your connection and try again. Your card is saved.",
    ru: "Не удалось загрузить файл. Проверьте соединение и попробуйте ещё раз. Открытка сохранена.",
    uk: "Не вдалося завантажити файл. Перевірте з’єднання і спробуйте ще раз. Листівку збережено.",
    pl: "Nie udało się wczytać pliku. Sprawdź połączenie i spróbuj ponownie. Kartka jest zapisana.",
    de: "Die Datei konnte nicht geladen werden. Prüfen Sie die Verbindung und versuchen Sie es erneut. Ihre Karte ist gespeichert.",
    fr: "Le fichier n’a pas pu être chargé. Vérifiez la connexion et réessayez. Votre carte est enregistrée.",
  },
  write: {
    en: "The file could not be saved to the chosen place. Your card is saved; please try again.",
    ru: "Не удалось сохранить файл в выбранное место. Открытка сохранена, попробуйте ещё раз.",
    uk: "Не вдалося зберегти файл у вибране місце. Листівку збережено, спробуйте ще раз.",
    pl: "Nie udało się zapisać pliku w wybranym miejscu. Kartka jest zapisana, spróbuj ponownie.",
    de: "Die Datei konnte am gewählten Ort nicht gespeichert werden. Ihre Karte ist gespeichert, bitte erneut versuchen.",
    fr: "Le fichier n’a pas pu être enregistré à l’endroit choisi. Votre carte est enregistrée, réessayez.",
  },
  manual: {
    en: "This browser cannot send the video file directly. Press Download, then attach the saved MP4 file in WhatsApp, Telegram or another app.",
    ru: "Этот браузер не может передать видеофайл напрямую. Нажмите «Скачать», затем прикрепите сохранённый файл MP4 в WhatsApp, Telegram или другом приложении.",
    uk: "Цей браузер не може передати відеофайл напряму. Натисніть «Завантажити», потім прикріпіть збережений файл MP4 у WhatsApp, Telegram чи іншому застосунку.",
    pl: "Ta przeglądarka nie może przekazać pliku wideo bezpośrednio. Naciśnij „Pobierz”, a następnie dołącz zapisany plik MP4 w WhatsApp, Telegramie lub innej aplikacji.",
    de: "Dieser Browser kann die Videodatei nicht direkt senden. Drücken Sie „Herunterladen“ und hängen Sie die gespeicherte MP4-Datei in WhatsApp, Telegram oder einer anderen App an.",
    fr: "Ce navigateur ne peut pas envoyer le fichier vidéo directement. Appuyez sur « Télécharger », puis joignez le fichier MP4 enregistré dans WhatsApp, Telegram ou une autre application.",
  },
  again: {
    en: "The file is ready now. Press the send button once more.",
    ru: "Файл готов. Нажмите кнопку отправки ещё раз.",
    uk: "Файл готовий. Натисніть кнопку надсилання ще раз.",
    pl: "Plik jest gotowy. Naciśnij przycisk wysyłania jeszcze raz.",
    de: "Die Datei ist jetzt bereit. Drücken Sie die Senden-Taste noch einmal.",
    fr: "Le fichier est prêt. Appuyez encore une fois sur le bouton d’envoi.",
  },
};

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

  // The finished MP4 is read once, when the viewer opens, and kept in memory:
  // Download and Share then act inside the press itself (browsers refuse a
  // share sheet opened after a long wait) and never load the file twice.
  const fileName = shareFileName(title || "live-greeting-card", "mp4");
  const prepared = useRef<{ url: string; name: string; file: File | null; pending: Promise<File> } | null>(null);
  const getFile = useCallback((): Promise<File> => {
    const held = prepared.current;
    if (held && held.url === videoUrl && held.name === fileName) return held.pending;
    const entry: { url: string; name: string; file: File | null; pending: Promise<File> } = {
      url: videoUrl,
      name: fileName,
      file: null,
      // Read fresh from storage (never the player's cached copy) and handed
      // over as plain "video/mp4", without codec parameters.
      pending: fetchShareFile(videoUrl, fileName, "video/mp4", { fresh: true, plainType: true }).then(
        (file) => {
          if (!/^(video\/|application\/octet-stream$)/i.test(file.type)) throw new Error("invalid_media");
          entry.file = file;
          return file;
        },
        (err: unknown) => {
          // A failed read is not remembered, so the next press tries again.
          if (prepared.current === entry) prepared.current = null;
          throw err;
        },
      ),
    };
    prepared.current = entry;
    return entry.pending;
  }, [videoUrl, fileName]);

  useEffect(() => {
    void getFile().catch(() => undefined);
  }, [getFile]);

  function reportFileError(e: unknown, fallback: string) {
    const code = e instanceof Error ? e.message : "";
    if (code === "media_unavailable") toast.error(NOTES.expired[lang]);
    else if (code === "media_network") toast.error(NOTES.network[lang]);
    else toast.error(fallback);
  }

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
      type Writable = { write: (b: Blob) => Promise<void>; close: () => Promise<void>; abort: () => Promise<void> };
      type Picker = (options: unknown) => Promise<{ createWritable: () => Promise<Writable> }>;
      const picker = (window as unknown as { showSaveFilePicker?: Picker }).showSaveFilePicker;
      let target: Awaited<ReturnType<Picker>> | null = null;
      if (typeof picker === "function") {
        try {
          // The Save dialog must be asked for inside the press, before any waiting.
          target = await picker.call(window, {
            suggestedName: fileName,
            types: [{ description: "MP4", accept: { "video/mp4": [".mp4"] } }],
          });
        } catch (e) {
          // The person closed the dialog: nothing is downloaded behind their back.
          if (e instanceof DOMException && e.name === "AbortError") return;
          // The browser refused the dialog (e.g. inside an embedded preview
          // frame): continue with an ordinary browser download instead.
          target = null;
        }
      }
      let file: File;
      try {
        file = await getFile();
      } catch (e) {
        reportFileError(e, t("llc_download_failed"));
        return;
      }
      if (target) {
        try {
          const stream = await target.createWritable();
          try {
            await stream.write(file);
            await stream.close();
          } catch (e) {
            await stream.abort().catch(() => undefined);
            throw e;
          }
        } catch {
          toast.error(NOTES.write[lang]);
          return;
        }
        // Only a file really written and closed on disk counts as delivery.
        onDelivered?.("download");
      } else {
        // An anchor click is not evidence of a saved file: the download is
        // offered, but retention is never started from an unobserved save.
        const href = URL.createObjectURL(file);
        const a = document.createElement("a");
        a.href = href;
        a.download = file.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(href), 30_000);
        toast.info(NOTES.requested[lang]);
      }
    } catch {
      toast.error(t("llc_download_failed"));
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
    // No file sharing in this browser: say how to send the file by hand.
    if (!canFileShare) {
      toast.info(NOTES.manual[lang], { duration: 12_000 });
      return;
    }
    setBusy("share");
    try {
      const held = prepared.current;
      const ready = held && held.url === videoUrl && held.name === fileName ? held.file : null;
      let file: File;
      try {
        file = ready ?? (await getFile());
      } catch (e) {
        reportFileError(e, t("sh_failed"));
        return;
      }
      const result = await shareMediaFile({
        url: videoUrl,
        file,
        filename: fileName,
        mimeType: "video/mp4",
        title: title || t("llc_title"),
      });
      // Windows Web Share may resolve on opening the picker, not handoff.
      // Never classify that early resolution as a completed share.
      if (result === "shared" && !/Windows/i.test(navigator.userAgent)) onDelivered?.("share");
      if (result === "unsupported") toast.info(NOTES.manual[lang], { duration: 12_000 });
      // The file was still loading during the press, so the browser may have
      // refused the late share sheet; it is in memory now and a new press works.
      else if (result === "failed" && ready) toast.error(t("sh_failed"));
      else if (result === "failed") toast.info(NOTES.again[lang]);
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
