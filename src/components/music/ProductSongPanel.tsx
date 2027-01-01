import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { musicCopy } from "@/lib/music/ui-copy";
import { getProductMusic, requestProductMusic, saveProductMusicBrief, prepareProductMusicLyrics, selectProductMusic } from "@/lib/music/product-music.functions";
import type { MusicHistoryItem } from "@/lib/music/operations";
import { nextMusicPrice } from "@/lib/music/operations";
import { useRefreshCreditBalance } from "@/lib/credits/useCreditBalance";
import { MusicBriefForm } from "./MusicBriefForm";
import { MusicHistory } from "./MusicHistory";

export function ProductSongPanel({ product, contextId, onSelected }: { product: "live_cards" | "memory_book"; contextId: string; onSelected: (item: MusicHistoryItem) => void }) {
  const { lang } = useI18n();
  const c = musicCopy(lang);
  const load = useServerFn(getProductMusic);
  const request = useServerFn(requestProductMusic);
  const save = useServerFn(saveProductMusicBrief);
  const lyrics = useServerFn(prepareProductMusicLyrics);
  const select = useServerFn(selectProductMusic);
  const [kind, setKind] = useState<"instrumental" | "vocal">("vocal");
  const [busy, setBusy] = useState(false);
  const input = { product, contextId };
  const refreshCredits = useRefreshCreditBalance();
  const query = useQuery({ queryKey: ["product-music", product, contextId], queryFn: () => load({ data: input }), retry: false, refetchInterval: q => q.state.data?.history.some(item => ["queued", "submitting", "processing", "saving"].includes(item.status)) ? 15_000 : false });
  // A charge or a refund shows in the history first; the shared balance follows it.
  const movement = (query.data?.history ?? []).map(item => `${item.id}:${item.status}`).join("|");
  useEffect(() => { refreshCredits(); }, [movement, refreshCredits]);
  const tariff = query.data?.tariffs[kind];
  const next = tariff && query.data ? nextMusicPrice(tariff, query.data.history, kind) : { repeat: false, price: null, available: false };
  return <section className="space-y-4 border-t border-border pt-4">
    <div className="flex flex-wrap gap-2">{(["instrumental", "vocal"] as const).map(value => <Button key={value} variant={kind === value ? "default" : "outline"} size="sm" onClick={() => setKind(value)}>{c[value]}</Button>)}</div>
    {query.isPending && <p role="status">…</p>}
    {query.isError && <div role="alert"><p className="text-destructive">{c.error}</p><Button variant="outline" onClick={() => void query.refetch()}>{c.retry}</Button></div>}
    {query.data && tariff && <>
      <MusicBriefForm key={`${product}-${contextId}-${kind}`} dictation={product === "live_cards"} kind={kind} busy={busy} ready={query.data.generationReady && next.available} blockers={query.data.blockers} maximumSeconds={tariff.seconds} price={next.price} repeat={next.repeat} {...(query.data.briefs[kind] ? { initialBrief: query.data.briefs[kind] } : {})}
        onSave={async brief => { await save({ data: { ...input, brief } }); }}
        onPrepareLyrics={brief => lyrics({ data: { ...input, brief } })}
        onGenerate={async brief => { if (busy || next.price === null) return; setBusy(true); try { await request({ data: { ...input, brief, requestKey: crypto.randomUUID(), expectedPrice: next.price } }); await query.refetch(); } catch (error) { toast.error(error instanceof Error ? error.message : c.error); } finally { setBusy(false); } }} />
      <MusicHistory items={query.data.history} {...(!query.data.closed ? { onSelect: (id: string) => { if (busy) return; setBusy(true); void select({ data: { ...input, operationId: id } }).then(async state => { const item = state.history.find(result => result.id === id); if (item) onSelected(item); await query.refetch(); }).catch(() => toast.error(c.error)).finally(() => setBusy(false)); } } : {})} />
    </>}
  </section>;
}