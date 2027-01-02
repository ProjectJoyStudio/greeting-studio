import { photoCopy } from "@/lib/greeting-card/photos-i18n";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { getCardMusic, requestCardMusic, selectCardMusic, saveCardMusicBrief } from "@/lib/music/operations.functions";
import { fetchActiveTracks } from "@/lib/music/library";
import { musicCopy } from "@/lib/music/ui-copy";
import { MusicBriefForm } from "@/components/music/MusicBriefForm";
import { MusicHistory } from "@/components/music/MusicHistory";
import type { MusicBrief } from "@/lib/music/operations";
import { nextMusicPrice } from "@/lib/music/operations";
import type { CardMusicState } from "@/lib/music/operations";
import { useCreditBalance } from "@/lib/credits/useCreditBalance";
import { musicReasonCopy } from "@/lib/music/blocker-copy";
import { cardDeliveryErrorText, cardDeliveryText } from "@/lib/music/card-delivery-copy";

export function CardMusicPanel({ sessionKey, stopToken = "" }: { sessionKey: string; stopToken?: string }) {
  const { lang } = useI18n();
  const root = useRef<HTMLElement>(null);
  const playing = useRef<HTMLMediaElement | null>(null);
  useEffect(() => {
    const element = root.current;
    const stop = () => { playing.current?.pause(); element?.querySelectorAll("audio,video").forEach(media => { if (media instanceof HTMLMediaElement) media.pause(); }); };
    stop(); window.addEventListener("pagehide", stop);
    const hidden = () => { if (document.hidden) stop(); }; document.addEventListener("visibilitychange",hidden);
    return () => { stop(); window.removeEventListener("pagehide",stop); document.removeEventListener("visibilitychange",hidden); };
  },[stopToken]);
  const c = musicCopy(lang);
  const qc = useQueryClient();
  const { total: credits, loading: creditsLoading, refresh: refreshCredits } = useCreditBalance();
  const r = musicReasonCopy(lang);
  /** A refusal in the customer's language; codes without wording keep the general message. */
  const problem = (e: unknown) => { const code = e instanceof Error ? e.message : ""; return cardDeliveryErrorText(lang, e) ?? (code && r(code) !== code ? r(code) : c.error); };
  const load = useServerFn(getCardMusic);
  const choose = useServerFn(selectCardMusic);
  const request = useServerFn(requestCardMusic);
  const saveBrief = useServerFn(saveCardMusicBrief);
  const [view, setView] = useState<"none" | "library" | "instrumental" | "vocal">("none");
  const [busy, setBusy] = useState(false);
  const requestKey = useRef<string | null>(null);
  const data = useQuery({ queryKey: ["card-music", sessionKey], queryFn: () => load({ data: { sessionKey } }), enabled: Boolean(sessionKey), retry: false, refetchInterval: query => query.state.data?.history.some(item => ["queued", "submitting", "processing", "saving"].includes(item.status)) ? 5000 : false });
  // A charge or a refund shows in the history first; the shared balance follows it.
  const movement = (data.data?.history ?? []).map(item => `${item.id}:${item.status}`).join("|");
  useEffect(() => { void refreshCredits(); }, [movement, refreshCredits]);
  const initialized = useRef(false);
  useEffect(() => {
    if (!data.data || initialized.current) return;
    initialized.current = true;
    const selection = data.data.selection;
    setView(selection.mode === "generated" ? (data.data.history.find(h => h.id === selection.generationId)?.kind === "vocal" ? "vocal" : "instrumental") : selection.mode);
  }, [data.data]);
  const tracks = useQuery({ queryKey: ["music-library-active"], queryFn: fetchActiveTracks, enabled: view === "library" || data.data?.selection.mode === "library", retry: false });
  const chosen = data.data?.selection;
  const chosenTrack = chosen?.mode === "library" ? tracks.data?.find(track => track.id === chosen.trackId) : undefined;
  const chosenSong = chosen?.mode === "generated" ? data.data?.history.find(item => item.id === chosen.generationId) : undefined;
  const chosenUrl = chosenTrack?.audioUrl ?? chosenSong?.url ?? null;
  /** Library music follows its own switch; instrumental and song follow their existing availability switches. */
  const offered = (mode: "none" | "library" | "instrumental" | "vocal") => mode === "none" || (mode === "library" ? Boolean(data.data?.libraryReady) || data.data?.selection.mode === "library" : Boolean(data.data?.tariffs[mode].enabled));
  async function select(mode: "none" | "library" | "generated", id: string | null) {
    if (busy) return;
    setBusy(true);
    try { const state = await choose({ data: { sessionKey, mode, trackId: mode === "library" ? id : null, generationId: mode === "generated" ? id : null } }); qc.setQueryData(["card-music", sessionKey], state); }
    catch (e) { toast.error(problem(e)); }
    finally { setBusy(false); }
  }
  async function generate(brief: MusicBrief) {
    const tariff = data.data?.tariffs[brief.kind];
    const next = tariff && data.data ? nextMusicPrice(tariff, data.data.history, brief.kind) : null;
    if (!next?.available || next.price === null || busy || !data.data?.generationReady) return;
    setBusy(true);
    requestKey.current ??= crypto.randomUUID();
    try { await request({ data: { sessionKey, brief, expectedPrice: next.price, requestKey: requestKey.current } }); requestKey.current = null; await data.refetch(); }
    catch (e) { toast.error(problem(e)); }
    finally { setBusy(false); }
  }
  return <section ref={root} onPlayCapture={event => { if (event.target instanceof HTMLMediaElement) { if (playing.current !== event.target) playing.current?.pause(); playing.current = event.target; } root.current?.querySelectorAll("audio,video").forEach(media => { if (media !== event.target && media instanceof HTMLMediaElement) media.pause(); }); }} className="space-y-4 border-t border-border pt-5"><h2 className="font-display text-lg font-semibold">{c.music}</h2>
    {data.isPending && <p role="status">…</p>}
    {data.isError && <div role="alert" className="space-y-2 text-sm text-destructive"><p>{c.error}</p><Button variant="outline" onClick={() => void data.refetch()}>{c.retry}</Button></div>}
    {data.data && <>
      <div className="grid gap-2 sm:grid-cols-2">{(data.data.freeGrant ? ["none", "library"] as const : ["none", "library", "instrumental", "vocal"] as const).map(mode => <label key={mode} className="flex min-w-0 items-center gap-2 text-sm"><input type="radio" name={`card-music-${sessionKey}`} checked={view === mode} disabled={busy || data.data.closed || (view !== mode && !offered(mode))} onChange={() => { setView(mode); if (mode === "none" && data.data.selection.mode !== "none") void select("none", null); }} /><span>{c[mode]}</span></label>)}</div>
      {data.data.freeGrant && <p className="text-sm text-muted-foreground">{photoCopy("freeMusic",lang)}</p>}
      {view === "library" && !data.data.libraryReady && <p role="status" className="text-sm text-muted-foreground">{cardDeliveryText(lang, "music_library_not_activated")}</p>}
      {(view === "instrumental" || view === "vocal") && !data.data.tariffs[view].enabled && <p role="status" className="text-sm text-muted-foreground">{cardDeliveryText(lang, "kindOff")}</p>}
      {(view === "instrumental" || view === "vocal" || (view === "none" && !data.data.libraryReady)) && !data.data.deliveryReady && <p role="status" className="text-sm text-muted-foreground">{data.data.generationReady ? r("mp4_later") : c.offline}</p>}
      {data.data.selection.mode !== "none" && <div className="space-y-2 rounded-md border border-border p-3"><p className="min-w-0 break-words text-sm font-medium">{cardDeliveryText(lang, "selectedTitle")}: {chosenTrack?.title ?? chosenSong?.title ?? (data.data.selection.mode === "library" ? c.library : c.music)}</p>{chosenUrl && <audio controls preload="none" src={chosenUrl} className="h-10 w-full max-w-full" />}</div>}
      {view === "library" && <div className="space-y-3">{tracks.isError && <p role="alert">{c.error}</p>}{(tracks.data ?? []).map(track => <div key={track.id} className="space-y-2 border-b border-border pb-3"><p className="text-sm">{track.title} · {cardDeliveryText(lang, "libraryFree")}</p>{track.audioUrl && <audio controls preload="none" src={track.audioUrl} className="h-10 w-full" />}<Button size="sm" variant="outline" disabled={busy || !data.data.libraryReady || data.data.closed || data.data.selection.trackId === track.id} onClick={() => void select("library", track.id)}>{c.choose}</Button></div>)}</div>}
      {(view === "instrumental" || view === "vocal") && !data.data.closed && !data.data.freeGrant && <MusicBriefForm key={view} enhanced kind={view} sessionKey={sessionKey} {...(data.data.briefs[view] ? { initialBrief: data.data.briefs[view] } : {})} onSave={async brief => { await saveBrief({ data: { sessionKey, brief } }); qc.setQueryData<CardMusicState>(["card-music", sessionKey], prev => prev ? { ...prev, briefs: { ...prev.briefs, [brief.kind]: brief } } : prev); }} blockers={data.data.generationBlockers ?? []} balance={creditsLoading ? null : credits} maximumSeconds={data.data.tariffs[view].seconds} price={nextMusicPrice(data.data.tariffs[view], data.data.history, view).price} repeat={nextMusicPrice(data.data.tariffs[view], data.data.history, view).repeat} busy={busy} ready={data.data.generationReady && nextMusicPrice(data.data.tariffs[view], data.data.history, view).available} onGenerate={generate} />}
      <MusicHistory items={data.data.history} {...(data.data.deliveryReady && !data.data.closed && !data.data.freeGrant ? { onSelect: (id: string) => void select("generated", id) } : {})} />
    </>}
  </section>;
}
