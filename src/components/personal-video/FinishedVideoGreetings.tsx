import { useState } from "react";
import { MarkingHoldNotice } from "@/components/content-marking/marking-hold";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Clock, Download, Loader2, Share2, Video } from "lucide-react";
import { toast } from "sonner";

import { useI18n } from "@/lib/i18n";
import { beginPvgDownload, listFinishedPvg } from "@/lib/personal-video/video-render.functions";
import { pvgDaysLeft } from "@/lib/personal-video/delivery";
import { downloadPvgFilm, sharePvgFilm } from "./film-actions";

const LOCALE: Record<string, string> = { en: "en-GB", ru: "ru-RU", uk: "uk-UA", pl: "pl-PL", de: "de-DE", fr: "fr-FR" };

/** Finished, read-only greetings: watch, download and share for 7 days after the first download. */
export function FinishedVideoGreetings() {
  const { t, lang } = useI18n();
  const list = useServerFn(listFinishedPvg);
  const begin = useServerFn(beginPvgDownload);
  const queryClient = useQueryClient();
  const finished = useQuery({ queryKey: ["pvg", "finished"], queryFn: () => list() });
  const [busy, setBusy] = useState<string | null>(null);
  const locale = LOCALE[lang] ?? lang;

  const when = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short" }).format(new Date(iso));

  async function download(projectId: string, videoId: string) {
    if (busy) return;
    setBusy(`d:${projectId}`);
    try {
      const res = await begin({ data: { projectId, videoId } });
      if (!res.ok) {
        toast.error(t(res.error));
        if (res.error === "pvd_expired") void queryClient.invalidateQueries({ queryKey: ["pvg", "finished"] });
        return;
      }
      await downloadPvgFilm(res.url, res.fileName);
    } catch {
      toast.error(t("pvr_download_failed"));
    } finally {
      setBusy(null);
    }
  }

  async function share(projectId: string, url: string, fileName: string) {
    if (busy) return;
    setBusy(`s:${projectId}`);
    try {
      await sharePvgFilm(url, fileName, t("pvr_deliver_title"), t);
    } finally {
      setBusy(null);
    }
  }

  const items = finished.data ?? [];

  return (
    <section className="mt-12" aria-labelledby="pvg-finished-title">
      <h2 id="pvg-finished-title" className="font-display text-xl font-semibold tracking-tight">
        {t("pvd_section_title")}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">{t("pvd_section_sub")}</p>

      {finished.isLoading ? (
        <p className="mt-6 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
        </p>
      ) : items.length === 0 ? (
        <p className="mt-6 text-sm text-muted-foreground">{t("pvd_section_empty")}</p>
      ) : (
        <div className="mt-6 grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((item) => {
            const days = pvgDaysLeft(item.accessExpiresAt);
            return (
              <article
                key={item.projectId}
                data-testid="pvg-finished-card"
                className="min-w-0 overflow-hidden rounded-2xl border border-border/60 bg-card/70 shadow-warm"
              >
                <div className="aspect-video w-full bg-black">
                  {item.open && item.videoUrl ? (
                    <video
                      src={item.videoUrl}
                      controls
                      playsInline
                      preload="metadata"
                      controlsList="nodownload"
                      className="h-full w-full"
                      aria-label={t("pvd_watch")}
                    />
                  ) : item.open && item.hold ? (
                    <div className="flex h-full w-full items-center overflow-auto p-2">
                      <MarkingHoldNotice kind={item.hold} t={t} />
                    </div>
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-muted-foreground">
                      <Video className="h-6 w-6 opacity-50" />
                    </div>
                  )}
                </div>
                <div className="space-y-2 p-4">
                  <p className="truncate font-display text-base font-semibold">
                    {item.recipientName || t("pvd_section_title")}
                  </p>
                  {item.occasion && <p className="truncate text-xs text-muted-foreground">{item.occasion}</p>}
                  {item.open ? (
                    <p className="flex items-start gap-1.5 text-xs text-primary">
                      <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span className="min-w-0">
                        {t("pvd_available_until").replace("{date}", when(item.accessExpiresAt))}
                        <br />
                        {days <= 1 ? t("pvd_last_day") : t("pvd_days_left").replace("{n}", String(days))}
                      </span>
                    </p>
                  ) : (
                    <p className="text-xs text-destructive">
                      {t("pvd_expired_on").replace("{date}", when(item.accessExpiresAt))}
                    </p>
                  )}
                  {item.open && item.videoUrl && (
                    <div className="grid gap-2 pt-1 min-[380px]:grid-cols-2">
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void download(item.projectId, item.videoId)}
                        className="inline-flex items-center justify-center gap-2 rounded-full bg-gold-gradient px-4 py-2.5 text-center text-xs font-semibold text-primary-foreground shadow-warm disabled:opacity-60"
                      >
                        {busy === `d:${item.projectId}` ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : <Download className="h-4 w-4 shrink-0" />}
                        {t("pvr_download")}
                      </button>
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void share(item.projectId, item.videoUrl!, item.fileName)}
                        className="inline-flex items-center justify-center gap-2 rounded-full border border-primary/50 px-4 py-2.5 text-center text-xs font-semibold text-primary transition hover:bg-primary/10 disabled:opacity-60"
                      >
                        {busy === `s:${item.projectId}` ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : <Share2 className="h-4 w-4 shrink-0" />}
                        {t("sh_share_video")}
                      </button>
                    </div>
                  )}
                  {item.open && <p className="text-[11px] leading-relaxed text-muted-foreground">{t("pvd_read_only_note")}</p>}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
