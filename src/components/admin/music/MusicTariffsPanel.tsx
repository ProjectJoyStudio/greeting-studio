import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getProductMusicAdministration, saveProductMusicTariff, saveMusicProcessingLimits, clearMusicProviderPause } from "@/lib/music/processing-admin.functions";
import { MUSIC_PRODUCTS, type MusicProduct } from "@/lib/music/dispatch";
import { MusicHistory } from "@/components/music/MusicHistory";
import { musicCopy } from "@/lib/music/ui-copy";
import type { MusicTariff } from "@/lib/music/operations";

export function MusicTariffsPanel() {
  const load = useServerFn(getProductMusicAdministration);
  const clearPause = useServerFn(clearMusicProviderPause);
  const [clearing, setClearing] = useState(false);
  const [product, setProduct] = useState<MusicProduct>("create_card");
  const query = useQuery({ queryKey: ["admin-music-tariffs", product], queryFn: () => load({ data: { product } }), retry: false });
  const { lang } = useI18n(); const c = musicCopy(lang);
  return <section className="space-y-4 border-t border-border pt-5"><h2 className="text-lg font-semibold">{c.music}</h2><div className="flex flex-wrap gap-2">{MUSIC_PRODUCTS.map(value => <Button key={value} size="sm" variant={value === product ? "default" : "outline"} onClick={() => setProduct(value)}>{value === "create_card" ? "Create Card" : value === "live_cards" ? "Live Cards" : "Memory Book"}</Button>)}</div>{query.isPending && <p>…</p>}{query.isError && <div role="alert"><p className="text-destructive">{c.error}</p><Button variant="outline" onClick={() => void query.refetch()}>{c.retry}</Button></div>}{query.data && <><p className="text-sm text-muted-foreground">{query.data.runtime.generation_enabled ? c.offline : c.pending}</p><div className="grid gap-6 md:grid-cols-2">{(["instrumental", "vocal"] as const).map(kind => <TariffEditor key={`${product}-${kind}-${JSON.stringify(query.data.tariffs[kind])}`} product={product} kind={kind} tariff={query.data.tariffs[kind]} onSaved={() => void query.refetch()} />)}</div><LimitsEditor key={JSON.stringify(query.data.limits)} limits={query.data.limits} onSaved={() => void query.refetch()} /><div className="space-y-1 rounded-md border border-border p-3 text-xs"><p className="text-sm font-medium">{c.scheduler}: {query.data.scheduler === "active" ? c.schedActive : query.data.scheduler === "inactive" ? c.schedInactive : c.schedUnavailable}</p><p>{query.data.runtime.generation_enabled && query.data.runtime.customer_enabled && query.data.runtime.dispatch_enabled ? c.customerOn : c.customerOff}</p><p className="break-words">{c.lastRun}: {query.data.signal.last_callback_at ? new Date(query.data.signal.last_callback_at).toLocaleString(lang) : "—"} · {query.data.signal.last_callback_result ?? "—"}</p><p className="break-words">{c.nextRun}: {query.data.signal.next_attempt_at ? new Date(query.data.signal.next_attempt_at).toLocaleString(lang) : "—"} · {query.data.signal.desired_state}</p><p className="break-words">{Object.entries(query.data.queueCounts).map(([k, v]) => `${k}: ${v}`).join(" · ") || c.empty}</p></div>{query.data.providers.map(provider => <p className="text-xs" key={provider.provider}>{provider.provider}: {provider.pause_reason ?? "—"} · {provider.paused_until ?? "—"}{provider.pause_reason && (provider.provider === "Replicate" || provider.provider === "Runware") && <Button size="sm" variant="outline" disabled={clearing} onClick={() => { const name = provider.provider; if (name !== "Replicate" && name !== "Runware") return; setClearing(true); void clearPause({ data: { provider: name } }).then(() => query.refetch()).catch(() => toast.error(c.error)).finally(() => setClearing(false)); }}>{c.resume}</Button>}</p>)}<FinanceSummary finance={query.data.finance} /><MusicHistory items={query.data.history} admin />{query.data.mp4.map(job => <p className="break-all text-xs" key={job.id}>MP4 · {job.id} · {c.user}: {job.owner_user_id} · {c.order}: {job.order_id} · {job.status} · {job.error_code ?? "—"} · {job.next_attempt_at}</p>)}</>}</section>;
}
function TariffEditor({ product, kind, tariff, onSaved }: { product: MusicProduct; kind: "instrumental" | "vocal"; tariff: MusicTariff; onSaved: () => void }) {
  const { lang } = useI18n(); const c = musicCopy(lang);
  const save = useServerFn(saveProductMusicTariff);
  const [values, setValues] = useState({ price: tariff.price === null ? "" : String(tariff.price), repeatPrice: tariff.repeatPrice === null ? "" : String(tariff.repeatPrice), seconds: tariff.seconds === null ? "" : String(tariff.seconds) });
  const [enabled, setEnabled] = useState(tariff.enabled);
  const [busy, setBusy] = useState(false);
  return <form className="space-y-3" onSubmit={async e => { e.preventDefault(); if (busy) return; setBusy(true); try { await save({ data: { product, kind, price: values.price === "" ? null : Number(values.price), repeatPrice: values.repeatPrice === "" ? null : Number(values.repeatPrice), seconds: values.seconds === "" ? null : Number(values.seconds), enabled } }); onSaved(); toast.success(c.save); } catch (e) { toast.error(e instanceof Error ? e.message : c.error); } finally { setBusy(false); } }}>
    <h3 className="font-medium">{c[kind]}</h3>{(["price", "repeatPrice", "seconds"] as const).map(key => <label key={key} className="grid gap-1 text-sm">{c[key]}<Input type="number" min={key === "seconds" ? 1 : 0} step={1} max={key === "seconds" ? 3600 : undefined} placeholder={c.notSet} value={values[key]} onChange={e => setValues(v => ({ ...v, [key]: e.target.value }))} /></label>)}
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} />{c.available}</label><Button type="submit" disabled={busy || (enabled && Object.values(values).some(v => v === ""))}>{c.save}</Button>
  </form>;
}

type Limits = Awaited<ReturnType<typeof getProductMusicAdministration>>["limits"];
function LimitsEditor({ limits, onSaved }: { limits: Limits; onSaved: () => void }) {
  const { lang } = useI18n(); const c = musicCopy(lang);
  const save = useServerFn(saveMusicProcessingLimits);
  const [busy, setBusy] = useState(false);
  const [values, setValues] = useState({ music_batch: limits.music_batch, replicate_concurrency: limits.replicate_concurrency, runware_concurrency: limits.runware_concurrency, mp4_concurrency: limits.mp4_concurrency, submissions_per_day: limits.submissions_per_day });
  const [cost, setCost] = useState(limits.provider_cost_cap_usd === null ? "" : String(limits.provider_cost_cap_usd));
  const names = { music_batch: c.batch, replicate_concurrency: "Replicate", runware_concurrency: "Runware", mp4_concurrency: "MP4", submissions_per_day: c.dailyLimit };
  return <form className="space-y-3 border-t border-border pt-4" onSubmit={async event => { event.preventDefault(); setBusy(true); try { await save({ data: { ...values, provider_cost_cap_usd: cost === "" ? null : Number(cost) } }); onSaved(); } catch (error) { toast.error(error instanceof Error ? error.message : c.error); } finally { setBusy(false); } }}>
    <h3 className="font-medium">{c.capacity}</h3><div className="grid gap-3 sm:grid-cols-2">{(Object.keys(values) as (keyof typeof values)[]).map(key => <label key={key} className="grid gap-1 text-sm">{names[key]}<Input type="number" min={key === "music_batch" ? 3 : 1} max={key === "music_batch" ? 24 : key === "mp4_concurrency" ? 8 : key === "submissions_per_day" ? 10000 : 16} step={1} value={values[key]} onChange={event => setValues(value => ({ ...value, [key]: Number(event.target.value) }))} /></label>)}<label className="grid gap-1 text-sm">{c.costCap}<Input type="number" min={0.01} step={0.01} value={cost} onChange={event => setCost(event.target.value)} /></label></div><Button type="submit" disabled={busy}>{c.save}</Button>
  </form>;
}

function FinanceSummary({ finance }: { finance: Awaited<ReturnType<typeof getProductMusicAdministration>>["finance"] }) {
  const { lang } = useI18n(); const c = musicCopy(lang);
  return <div className="space-y-1 border-t border-border pt-4 text-sm"><h3 className="font-medium">{c.finance}</h3>
    <p>{c.purchases}: {finance.purchases} · {c.repeats}: {finance.repeats}</p>
    <p>{c.charged}: {finance.collected} · {c.refunded}: {finance.refunded}</p>
    <p>{c.cost}: ${finance.providerSpendUsd.toFixed(4)}{finance.attemptsWithoutCost ? ` · ${c.unknown}: ${finance.attemptsWithoutCost}` : ""}</p>
    <p>{c.paymentErrors}: {finance.paymentErrors} · {c.fundsErrors}: {finance.fundsErrors}</p>
    {finance.balances.map(b => <p key={b.provider}>{b.provider}: {b.balance === null ? c.balanceUnavailable : b.balance}</p>)}
  </div>;
}
