import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAiPreviewMarks } from "@/hooks/use-ai-preview-marks";
import { AiPageMark } from "@/components/content-marking/AiPreviewMark";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Check, Film, Loader2, Pause, Play, RotateCcw, Send, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

import { useI18n } from "@/lib/i18n";
import { creditWord } from "@/lib/credits/i18n";
import { useCreditBalance, useRefreshCreditBalance } from "@/lib/credits/useCreditBalance";
import { musicUrl } from "@/lib/music/library";
import type { PvgMusicSettings } from "@/lib/music/types";
import {
  getPvgVideo,
  beginPvgDownload,
  attachPvgVideoMix,
  preparePvgVideoMix,
  retryPvgVideo,
  selectPvgVideoVariant,
  startPvgVideo,
} from "@/lib/personal-video/video-render.functions";
import {
  isPvgVideoRunning,
  pvgVideoStatusKey,
} from "@/lib/personal-video/video-render";
import { DeliveryDialog } from "./DeliveryDialog";
import { PriceConfirmDialog } from "./PriceConfirmDialog";
import { supabase } from "@/integrations/supabase/client";
import {
  canMixInBrowser,
  hasMusicChoice,
  mixMusicIntoVideo,
  musicMixSignature,
} from "@/lib/personal-video/mix/music-mix";

/**
 * The film itself: the one button that confirms the order, the calm progress
 * of the work and, at the end, the finished greeting. The greeting voice is
 * already inside the film — only the chosen music is added on top of it.
 */
export function FinalVideoPanel({
  projectId,
  music,
  disabled,
  onChanged,
  onEditDescription,
}: {
  projectId: string;
  music: PvgMusicSettings;
  disabled?: boolean;
  onChanged?: () => void;
  /** Takes the customer back to the free animation-description field. */
  onEditDescription?: () => void;
}) {
  const { t, lang } = useI18n();
  const navigate = useNavigate();
  const load = useServerFn(getPvgVideo);
  const start = useServerFn(startPvgVideo);
  const retry = useServerFn(retryPvgVideo);
  const choose = useServerFn(selectPvgVideoVariant);
  const beginDownload = useServerFn(beginPvgDownload);
  const prepareMix = useServerFn(preparePvgVideoMix);
  const attachMix = useServerFn(attachPvgVideoMix);
  const { isTest, total, ready } = useCreditBalance();
  const refreshCredits = useRefreshCreditBalance();
  const word = creditWord(lang, isTest, t("pvg_credits_word"));

  const [starting, setStarting] = useState(false);
  const paymentClick = useRef(false);
  const [playing, setPlaying] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [delivering, setDelivering] = useState(false);
  const [mixing, setMixing] = useState(false);
  // The question is asked once per regeneration; after the customer has
  // chosen to edit the description it is not asked again for that edit.
  const [askAgain, setAskAgain] = useState(false);
  // Nothing is charged until the customer confirms the exact price here.
  const [confirm, setConfirm] = useState<{ again: boolean } | null>(null);
  const [descriptionEdited, setDescriptionEdited] = useState(false);
  const mixAttempts = useRef<Set<string>>(new Set());

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const musicRef = useRef<HTMLAudioElement | null>(null);

  const query = useQuery({
    queryKey: ["pvg", "video", projectId],
    queryFn: () => load({ data: { projectId } }),
    refetchInterval: (q) =>
      isPvgVideoRunning(q.state.data?.video ?? null) ||
      (q.state.data?.video?.status === "failed" && q.state.data.video.creditsCharged > 0)
        ? 5000
        : false,
  });
  const state = query.data ?? null;
  // The saved price the server will charge for the next film.
  const PVR_REGENERATION_CREDITS = state?.nextPrice ?? 5;
  const video = state?.video ?? null;
  const running = isPvgVideoRunning(video);
  const readyVariants = useMemo(
    () => (state?.variants ?? []).filter((v) => v.status === "ready" && v.videoUrl),
    [state],
  );
  const selected = useMemo(
    () =>
      readyVariants.find((v) => v.id === activeId) ??
      readyVariants.find((v) => v.id === state?.selectedId) ??
      readyVariants[0] ??
      null,
    [readyVariants, activeId, state],
  );
  // Whether the preview carries the visible AI icon (nothing while AI content marking is off).
  const aiMarked = useAiPreviewMarks(selected ? [{ product: "pvg", ref: `film:${selected.id}` }] : []);
  const confirmedBalance = state?.balance;
  useEffect(() => {
    // Background failure reconciliation can refund while this page is open.
    if (typeof confirmedBalance === "number") refreshCredits(confirmedBalance);
  }, [confirmedBalance, refreshCredits]);

  const bucket = music.mode === "upload" ? music.uploadBucket : music.trackBucket;
  const path = music.mode === "upload" ? music.uploadPath : music.trackPath;
  const musicQuery = useQuery({
    queryKey: ["pvg", "music-url", bucket, path],
    queryFn: () => musicUrl(bucket, path),
    enabled: Boolean(bucket && path),
  });
  const trackUrl = musicQuery.data ?? null;

  // One authoritative file: the music the customer chose is written into the
  // film itself, so the page and the downloaded copy sound exactly alike.
  const signature = musicMixSignature(music);
  const musicInside = (selected?.mixSignature ?? "none") === signature;
  const needsMix = Boolean(selected?.videoUrl) && !musicInside;

  useEffect(() => {
    if (!needsMix || mixing || !selected) return;
    const key = `${selected.id}:${signature}`;
    if (mixAttempts.current.has(key)) return;
    if (!canMixInBrowser()) return;
    mixAttempts.current.add(key);
    let cancelled = false;
    void (async () => {
      setMixing(true);
      try {
        const slot = await prepareMix({ data: { projectId, videoId: selected.id } });
        if (!slot.ok || !slot.sourceUrl || !slot.bucket || !slot.path || (!slot.token && !slot.uploadUrl)) {
          throw new Error("mix_slot_failed");
        }
        const original = await (await fetch(slot.sourceUrl)).blob();
        const track =
          hasMusicChoice(music) && trackUrl ? await (await fetch(trackUrl)).blob() : null;
        if (hasMusicChoice(music) && !track) throw new Error("music_missing");
        const mixed = await mixMusicIntoVideo(original, track, music);
        if (slot.uploadUrl) {
          // R2 project: short-lived signed PUT to one server-issued key.
          const put = await fetch(slot.uploadUrl, { method: "PUT", body: mixed, headers: { "Content-Type": "video/mp4" } });
          if (!put.ok) throw new Error("mix_upload_failed");
        } else {
          const up = await supabase.storage
            .from(slot.bucket)
            .uploadToSignedUrl(slot.path, slot.token!, mixed, { contentType: "video/mp4" });
          if (up.error) throw new Error(up.error.message);
        }
        await attachMix({
          data: { projectId, videoId: selected.id, path: slot.path, signature },
        });
        if (!cancelled) await query.refetch();
      } catch {
        if (!cancelled) toast.error(t("pvr_mix_failed"));
      } finally {
        if (!cancelled) setMixing(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsMix, selected?.id, signature, trackUrl]);

  /** The music steps back while the greeting inside the film is speaking. */
  const backgroundGain = useCallback(
    (isSpeaking: boolean) => (isSpeaking && music.ducking.enabled ? music.ducking.duckedGain : 1),
    [music.ducking.enabled, music.ducking.duckedGain],
  );

  useEffect(() => {
    if (videoRef.current) videoRef.current.volume = musicInside ? 1 : music.voiceVolume;
    if (musicRef.current) musicRef.current.volume = music.musicVolume * backgroundGain(playing);
  }, [music.voiceVolume, music.musicVolume, playing, backgroundGain, musicInside]);

  function stopAll() {
    videoRef.current?.pause();
    musicRef.current?.pause();
    setPlaying(false);
  }

  function togglePlay() {
    if (playing) {
      stopAll();
      return;
    }
    const v = videoRef.current;
    const track = musicRef.current;
    if (v) {
      v.currentTime = 0;
      v.volume = musicInside ? 1 : music.voiceVolume;
      void v.play().catch(() => undefined);
    }
    // Once the music lives inside the file, the second player stays silent.
    if (track && !musicInside) {
      track.currentTime = 0;
      track.loop = true;
      track.volume = music.musicVolume * backgroundGain(true);
      void track.play().catch(() => undefined);
    }
    setPlaying(true);
  }

  async function create(again = false) {
    // No payment starts while the current balance is unknown; the server still decides.
    if (paymentClick.current || starting || running || disabled || !state || !ready) return;
    if (total < state.nextPrice) {
      toast.error(t("pvr_err_credits"));
      return;
    }
    stopAll();
    paymentClick.current = true;
    setStarting(true);
    const storageKey = `pvg:payment:${projectId}`;
    let previousVideoId = state.previousVideoId;
    // A lost response must not become a new purchase on the next click/refresh.
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved) previousVideoId = saved === "initial" ? null : saved;
      else sessionStorage.setItem(storageKey, previousVideoId ?? "initial");
    } catch {
      /* Database predecessor validation remains authoritative. */
    }
    try {
      const res = await start({ data: { projectId, previousVideoId, again, expectedPrice: state.nextPrice } });
      try {
        sessionStorage.removeItem(storageKey);
      } catch {
        /* optional local safety */
      }
      if (!res.ok && res.error === "pp_price_changed") {
        void query.refetch();
        toast.error(t("pp_price_changed").replace("{price}", String(res.price ?? "")));
      } else if (!res.ok) {
        toast.error(t(res.error ?? "pvr_err_generic"));
      } else if (again) {
        toast.success(t("pvr_again_started"));
        setDescriptionEdited(false);
      }
      refreshCredits(res.balance);
      await query.refetch();
      onChanged?.();
    } catch {
      toast.error(t("pvr_err_temporary"));
    } finally {
      paymentClick.current = false;
      setStarting(false);
    }
  }

  /**
   * Another film costs credits, so the customer is first asked whether the
   * animation description should be changed. Nothing is charged or started
   * until they answer. Once they have chosen to edit, the question is not
   * repeated for that edit.
   */
  function requestAgain() {
    if (starting || running || disabled) return;
    if (descriptionEdited) {
      setConfirm({ again: true });
      return;
    }
    setAskAgain(true);
  }

  async function pick(videoId: string) {
    setActiveId(videoId);
    stopAll();
    try {
      await choose({ data: { projectId, videoId } });
      await query.refetch();
    } catch {
      // Choosing is free and harmless; the picture already switched.
    }
  }

  async function tryAgain() {
    if (paymentClick.current || starting || running || disabled) return;
    // Failed jobs are retained; a deliberate retry is a new successor purchase.
    await retry({ data: { projectId } });
    await query.refetch();
    setConfirm({ again: readyVariants.length > 0 });
  }

  /**
   * The first successful download starts the 7-day access window. The
   * greeting then lives, read-only, under "Finished video greetings".
   */
  async function requestDownload(videoId: string) {
    const res = await beginDownload({ data: { projectId, videoId } });
    return res.ok ? { url: res.url, fileName: res.fileName } : { error: res.error, ...(res.hold ? { hold: res.hold } : {}) };
  }

  async function onDownloaded() {
    setDelivering(false);
    stopAll();
    setActiveId(null);
    toast.success(t("pvd_downloaded_toast"));
    await navigate({ to: "/dashboard/video-greetings", replace: true });
  }

  return (
    <div className="mt-6 rounded-3xl border border-border/60 bg-card/70 p-5 shadow-warm">
      <p className="mb-4 flex items-center gap-2 font-display text-base font-semibold">
        <span className="text-primary">
          <Film className="h-4 w-4" />
        </span>
        {t("pvr_title")}
      </p>

      {selected ? (
        <div className="space-y-3">
          <div className="relative">
            <video
              key={selected.id}
              ref={videoRef}
              src={selected.videoUrl ?? undefined}
              playsInline
              controls={false}
              className="w-full rounded-2xl"
              onEnded={stopAll}
            />
            {/* One colour for the whole film, from frames spread over its length; the safe colour when they cannot be read. */}
            {((mark) => mark && <AiPageMark layers={[{ url: "", video: selected.videoUrl ?? "", box: { x: 0, y: 0, w: 1, h: 1 } }]} style={mark} />)(aiMarked("pvg", `film:${selected.id}`))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="ghost"
              type="button"
              onClick={togglePlay}
              className="h-auto whitespace-normal inline-flex items-center gap-2 rounded-full bg-gold-gradient px-5 py-2.5 text-sm font-semibold text-primary-foreground shadow-warm"
            >
              {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              {playing ? t("pvr_pause") : t("pvr_play")}
            </Button>
            <Button
              variant="ghost"
              type="button"
              disabled={mixing}
              onClick={() => {
                stopAll();
                setDelivering(true);
              }}
              className="h-auto whitespace-normal inline-flex items-center gap-2 rounded-full border border-border/60 px-4 py-2.5 text-sm font-medium transition hover:border-primary/50 disabled:opacity-60"
            >
              {mixing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              {t("pvr_deliver_open")}
            </Button>
          </div>
          <p className="text-xs text-primary">
            {mixing ? t("pvr_mixing_music") : t("pvr_status_ready")}
          </p>

          {readyVariants.length > 1 && (
            <div>
              <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {t("pvr_variants_title")}
              </p>
              <div className="flex flex-wrap gap-2">
                {readyVariants
                  .slice()
                  .sort((a, b) => a.variantIndex - b.variantIndex)
                  .map((v) => (
                    <Button
                      variant="ghost"
                      key={v.id}
                      type="button"
                      onClick={() => void pick(v.id)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-xs font-medium transition ${
                        v.id === selected.id
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-border/60 hover:border-primary/40"
                      }`}
                    >
                      {v.id === selected.id && <Check className="h-3.5 w-3.5" />}
                      {t("pvr_variant")} {v.variantIndex}
                    </Button>
                  ))}
              </div>
            </div>
          )}

          {running ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              {t(
                video?.paymentUncertain
                  ? "pvr_payment_uncertain"
                  : pvgVideoStatusKey(video?.status ?? "pending", video?.queued === true),
              )}
            </p>
          ) : (
            <div className="space-y-2 border-t border-border/60 pt-3">
              <Button
                variant="ghost"
                type="button"
                disabled={disabled || starting || !ready || total < PVR_REGENERATION_CREDITS}
                onClick={requestAgain}
                className="h-auto whitespace-normal inline-flex w-full items-center justify-center gap-2 rounded-full border border-primary/50 px-5 py-3 text-sm font-semibold text-primary transition hover:bg-primary/10 disabled:opacity-60"
              >
                {starting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                {t("pvr_again")} — {PVR_REGENERATION_CREDITS} {word}
              </Button>
              <p className="text-center text-[11px] leading-relaxed text-muted-foreground">
                {ready && total < PVR_REGENERATION_CREDITS ? t("pvr_err_credits") : t("pvr_again_note")}
              </p>

              {askAgain && (
                <div className="rounded-2xl border border-primary/40 bg-background/80 p-4">
                  <p className="text-sm font-medium">{t("pvr_again_confirm_title")}</p>
                  <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                    {t("pvr_again_confirm_note")}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      variant="ghost"
                      type="button"
                      onClick={() => {
                        setAskAgain(false);
                        setDescriptionEdited(true);
                        onEditDescription?.();
                      }}
                      className="h-auto whitespace-normal inline-flex flex-1 items-center justify-center rounded-full border border-border/60 px-4 py-2.5 text-xs font-medium transition hover:border-primary/50"
                    >
                      {t("pvr_again_edit")}
                    </Button>
                    <Button
                      variant="ghost"
                      type="button"
                      onClick={() => {
                        setAskAgain(false);
                        setConfirm({ again: true });
                      }}
                      className="h-auto whitespace-normal inline-flex flex-1 items-center justify-center rounded-full bg-gold-gradient px-4 py-2.5 text-xs font-semibold text-primary-foreground shadow-warm"
                    >
                      {t("pvr_again_now")} — {PVR_REGENERATION_CREDITS} {word}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}

          {trackUrl && (
            <audio ref={musicRef} src={trackUrl} preload="metadata" className="hidden" />
          )}

          {delivering && selected.videoUrl && (
            <DeliveryDialog
              videoUrl={selected.videoUrl}
              requestDownload={() => requestDownload(selected.id)}
              onDownloaded={() => void onDownloaded()}
              onClose={() => setDelivering(false)}
            />
          )}
        </div>
      ) : running ? (
        <div className="space-y-3">
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            {t(
              video?.paymentUncertain
                ? "pvr_payment_uncertain"
                : pvgVideoStatusKey(video?.status ?? "pending", video?.queued === true),
            )}
          </p>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary transition-all"
              style={{
                width:
                  video?.status === "pending"
                    ? video.queued ? "8%" : "20%"
                    : video?.status === "processing"
                      ? "60%"
                      : "92%",
              }}
            />
          </div>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            {t(video?.paymentUncertain ? "pvr_payment_uncertain_note" : "pvr_leave_note")}
          </p>
        </div>
      ) : video?.status === "failed" ? (
        <div className="space-y-3">
          {/* Only a film whose charge really came back says so. */}
          <p className="text-sm text-destructive">
            {t(video.creditsCharged > 0 ? "pvr_status_failed" : "pvr_status_failed_refunded")}
          </p>

          <Button
            variant="ghost"
            type="button"
            disabled={disabled || starting || !state}
            onClick={() => void tryAgain()}
            className="h-auto whitespace-normal inline-flex items-center gap-2 rounded-full border border-border/60 px-4 py-2.5 text-sm font-medium transition hover:border-primary/50 disabled:opacity-60"
          >
            <RotateCcw className="h-4 w-4" />
            {t("pvr_retry")}
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <Button
            variant="ghost"
            type="button"
            disabled={disabled || starting || !state}
            onClick={() => setConfirm({ again: false })}
            data-testid="pvg-create-video"
            className="h-auto w-full whitespace-normal rounded-full bg-gold-gradient px-6 py-4 text-base font-semibold text-primary-foreground shadow-warm disabled:opacity-60"
          >
            {starting ? t("pvr_creating") : t("pvr_create")}
          </Button>
          <p className="text-center text-[11px] leading-relaxed text-muted-foreground">
            {t("pvr_confirm_note")}
          </p>
        </div>
      )}
      {confirm && state && (
        <PriceConfirmDialog
          durationSeconds={state.durationSeconds}
          price={state.nextPrice}
          word={word}
          busy={starting}
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            const again = confirm.again;
            setConfirm(null);
            void create(again);
          }}
        />
      )}
    </div>
  );
}
