import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getProductMusicAdministration, setCardMp4Submissions, saveProductMusicTariff, saveMusicProcessingLimits, clearMusicProviderPause } from "@/lib/music/processing-admin.functions";
import { MUSIC_PRODUCTS, type MusicProduct } from "@/lib/music/dispatch";
import { MusicHistory } from "@/components/music/MusicHistory";
import { musicCopy } from "@/lib/music/ui-copy";
import { Mp4RecoveryList } from "./Mp4RecoveryList";
import type { MusicTariff } from "@/lib/music/operations";
import { MusicActivationPanel } from "./MusicActivationPanel";
import { safeGeneratorDiagnostic } from "@/lib/admin/generators/diagnostics";

export function MusicTariffsPanel() {
  const load = useServerFn(getProductMusicAdministration);
  const clearPause = useServerFn(clearMusicProviderPause);
  const [clearing, setClearing] = useState(false);
  const [product, setProduct] = useState<MusicProduct>("create_card");
  const query = useQuery({ queryKey: ["admin-music-tariffs", product], queryFn: () => load({ data: { product } }), retry: false });
  const { lang } = useI18n(); const c = musicCopy(lang);
  return <section className="space-y-4 border-t border-border pt-5"><h2 className="text-lg font-semibold">{c.music}</h2><div className="flex flex-wrap gap-2">{MUSIC_PRODUCTS.map(value => <Button key={value} size="sm" variant={value === product ? "default" : "outline"} onClick={() => setProduct(value)}>{value === "create_card" ? "Create Card" : value === "live_cards" ? "Live Cards" : "Memory Book"}</Button>)}</div>{query.isPending && <p>…</p>}{query.isError && <div role="alert"><p className="text-destructive">{safeGeneratorDiagnostic(query.error)}</p><Button variant="outline" onClick={() => void query.refetch()}>{c.retry}</Button></div>}{query.data && <><div className="grid gap-6 md:grid-cols-2">{(["instrumental", "vocal"] as const).map(kind => <TariffEditor key={`${product}-${kind}-${JSON.stringify(query.data.tariffs[kind])}`} product={product} kind={kind} tariff={query.data.tariffs[kind]} onSaved={() => query.refetch()} />)}</div>{product === "create_card" && <MusicActivationPanel data={query.data} onSaved={() => query.refetch()} />}<LimitsEditor key={JSON.stringify(query.data.limits)} limits={query.data.limits} onSaved={() => query.refetch()} /><div className="space-y-1 rounded-md border border-border p-3 text-xs"><p className="text-sm font-medium">{c.scheduler}: {query.data.scheduler === "active" ? c.schedActive : query.data.scheduler === "inactive" ? c.schedInactive : c.schedUnavailable}</p><p>{query.data.runtime.generation_enabled && query.data.runtime.customer_enabled && query.data.runtime.dispatch_enabled ? c.customerOn : c.customerOff}</p><p className="break-words">{c.lastRun}: {query.data.signal.last_callback_at ? new Date(query.data.signal.last_callback_at).toLocaleString(lang) : "—"} · {query.data.signal.last_callback_result ?? "—"}</p><p className="break-words">{c.nextRun}: {query.data.signal.next_attempt_at ? new Date(query.data.signal.next_attempt_at).toLocaleString(lang) : "—"} · {query.data.signal.desired_state}</p><p className="break-words">{Object.entries(query.data.queueCounts).map(([k, v]) => `${k}: ${v}`).join(" · ") || c.empty}</p></div>{query.data.providers.map(provider => <p className="text-xs" key={provider.provider}>{provider.provider}: {provider.pause_reason ?? "—"} · {provider.paused_until ?? "—"}{provider.pause_reason && (provider.provider === "Replicate" || provider.provider === "Runware") && <Button size="sm" variant="outline" disabled={clearing} onClick={() => { const name = provider.provider; if (name !== "Replicate" && name !== "Runware") return; setClearing(true); void clearPause({ data: { provider: name } }).then(() => query.refetch()).catch(() => toast.error(c.error)).finally(() => setClearing(false)); }}>{c.resume}</Button>}</p>)}<FinanceSummary finance={query.data.finance} /><MusicHistory items={query.data.history} admin />{product === "create_card" && <Mp4Panel data={query.data} onSaved={() => query.refetch()} />}</>}</section>;
}
function TariffEditor({ product, kind, tariff, onSaved }: { product: MusicProduct; kind: "instrumental" | "vocal"; tariff: MusicTariff; onSaved: () => void | Promise<unknown> }) {
  const { lang } = useI18n(); const c = musicCopy(lang);
  const save = useServerFn(saveProductMusicTariff);
  const [values, setValues] = useState({ price: tariff.price === null ? "" : String(tariff.price), repeatPrice: tariff.repeatPrice === null ? "" : String(tariff.repeatPrice), seconds: tariff.seconds === null ? "" : String(tariff.seconds) });
  const [enabled, setEnabled] = useState(tariff.enabled);
  const [busy, setBusy] = useState(false);
  return <form className="space-y-3" onSubmit={async e => { e.preventDefault(); if (busy) return; setBusy(true); try { await save({ data: { product, kind, price: values.price === "" ? null : Number(values.price), repeatPrice: values.repeatPrice === "" ? null : Number(values.repeatPrice), seconds: values.seconds === "" ? null : Number(values.seconds), enabled } }); await onSaved(); toast.success(c.save); } catch (e) { toast.error(e instanceof Error ? e.message : c.error); } finally { setBusy(false); } }}>
    <h3 className="font-medium">{c[kind]}</h3>{(["price", "repeatPrice", "seconds"] as const).map(key => <label key={key} className="grid gap-1 text-sm">{c[key]}<Input type="number" min={key === "seconds" ? 1 : 0} step={1} max={key === "seconds" ? 3600 : undefined} placeholder={c.notSet} value={values[key]} onChange={e => setValues(v => ({ ...v, [key]: e.target.value }))} /></label>)}
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} />{c.available}</label><Button type="submit" disabled={busy || (enabled && Object.values(values).some(v => v === ""))}>{c.save}</Button>
  </form>;
}

type Limits = Awaited<ReturnType<typeof getProductMusicAdministration>>["limits"];
function LimitsEditor({ limits, onSaved }: { limits: Limits; onSaved: () => void | Promise<unknown> }) {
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

type Admin = Awaited<ReturnType<typeof getProductMusicAdministration>>;
const MP4_RU = { title: "MP4 «Открытки» (RunPod CPU)", endpoint: "Сервис", configured: "настроен", notConfigured: "не настроен", key: "Ключ RunPod", submissions: "Новые MP4-задания", on: "разрешены", off: "остановлены", allow: "Разрешить", stop: "Остановить", confirm: "Разрешить отправку новых MP4-заданий в платный сервис RunPod?", profile: "Ресурсы (не проверены в работе)", none: "Заданий нет", cost: "стоимость неизвестна", deadline: "удаление", delivered: "выдано" };
const MP4_EN = { title: "Create Card MP4 (RunPod CPU)", endpoint: "Endpoint", configured: "configured", notConfigured: "not configured", key: "RunPod key", submissions: "New MP4 jobs", on: "allowed", off: "stopped", allow: "Allow", stop: "Stop", confirm: "Allow new MP4 jobs to be sent to the paid RunPod service?", profile: "Resources (not production-verified)", none: "No jobs", cost: "cost unknown", deadline: "deletion", delivered: "delivered" };
const MP4_COPY: Record<string, typeof MP4_EN> = { ru: MP4_RU, en: MP4_EN,
  uk: { title: "MP4 «Листівки» (RunPod CPU)", endpoint: "Сервіс", configured: "налаштовано", notConfigured: "не налаштовано", key: "Ключ RunPod", submissions: "Нові MP4-завдання", on: "дозволено", off: "зупинено", allow: "Дозволити", stop: "Зупинити", confirm: "Дозволити надсилання нових MP4-завдань до платного сервісу RunPod?", profile: "Ресурси (не перевірені в роботі)", none: "Завдань немає", cost: "вартість невідома", deadline: "видалення", delivered: "видано" },
  pl: { title: "MP4 Create Card (RunPod CPU)", endpoint: "Usługa", configured: "skonfigurowano", notConfigured: "nie skonfigurowano", key: "Klucz RunPod", submissions: "Nowe zadania MP4", on: "dozwolone", off: "zatrzymane", allow: "Zezwól", stop: "Zatrzymaj", confirm: "Zezwolić na wysyłanie nowych zadań MP4 do płatnej usługi RunPod?", profile: "Zasoby (niezweryfikowane w działaniu)", none: "Brak zadań", cost: "koszt nieznany", deadline: "usunięcie", delivered: "wydano" },
  de: { title: "Create Card MP4 (RunPod CPU)", endpoint: "Dienst", configured: "eingerichtet", notConfigured: "nicht eingerichtet", key: "RunPod-Schlüssel", submissions: "Neue MP4-Aufträge", on: "erlaubt", off: "gestoppt", allow: "Erlauben", stop: "Stoppen", confirm: "Das Senden neuer MP4-Aufträge an den kostenpflichtigen RunPod-Dienst erlauben?", profile: "Ressourcen (nicht im Betrieb geprüft)", none: "Keine Aufträge", cost: "Kosten unbekannt", deadline: "Löschung", delivered: "ausgegeben" },
  fr: { title: "MP4 Create Card (RunPod CPU)", endpoint: "Service", configured: "configuré", notConfigured: "non configuré", key: "Clé RunPod", submissions: "Nouvelles tâches MP4", on: "autorisées", off: "arrêtées", allow: "Autoriser", stop: "Arrêter", confirm: "Autoriser l'envoi de nouvelles tâches MP4 au service payant RunPod ?", profile: "Ressources (non vérifiées en fonctionnement)", none: "Aucune tâche", cost: "coût inconnu", deadline: "suppression", delivered: "remis" },
};
function Mp4Panel({ data, onSaved }: { data: Admin; onSaved: () => void | Promise<unknown> }) {
  const { lang } = useI18n(); const c = musicCopy(lang); const t = MP4_COPY[lang] ?? MP4_EN;
  const toggle = useServerFn(setCardMp4Submissions);
  const [busy, setBusy] = useState(false);
  const w = data.mp4Worker; const p = w.profile;
  const counts: Record<string, number> = {};
  for (const job of data.mp4) counts[job.status] = (counts[job.status] ?? 0) + 1;
  const ms = (v: number | null) => v === null ? "—" : `${Math.round(v / 1000)} s`;
  return <div className="space-y-2 rounded-md border border-border p-3 text-sm">
    <h3 className="font-medium">{t.title}</h3>
    <p>{t.endpoint}: {w.endpointConfigured ? t.configured : t.notConfigured} · {t.key}: {w.apiKeyConfigured ? t.configured : t.notConfigured}</p>
    <p className="flex flex-wrap items-center gap-2">{t.submissions}: <b>{data.runtime.mp4_enabled ? t.on : t.off}</b>
      <Button size="sm" variant="outline" disabled={busy || (!data.runtime.mp4_enabled && !(w.endpointConfigured && w.apiKeyConfigured && data.readiness?.background && data.readiness?.storageConfigured))} onClick={async () => { const enabled = !data.runtime.mp4_enabled; if (enabled && !window.confirm(t.confirm)) return; setBusy(true); try { await toggle({ data: { enabled } }); onSaved(); } catch (e) { toast.error(e instanceof Error ? e.message : c.error); } finally { setBusy(false); } }}>{data.runtime.mp4_enabled ? t.stop : t.allow}</Button></p>
    <p className="text-xs text-muted-foreground">{t.profile}: {p.resources.vcpus} vCPU · {p.resources.ram_gib} GiB RAM · {p.resources.temporary_disk_gib} GiB disk · timeout {p.endpoint.job_timeout_seconds}s · queue TTL {p.endpoint.queue_ttl_seconds}s · workers {p.endpoint.min_workers}–{p.endpoint.max_workers} · idle {p.endpoint.idle_timeout_seconds}s · FFmpeg threads {p.worker_environment.CARD_FFMPEG_THREADS} · image ≤{p.worker_environment.CARD_IMAGE_MAX_PIXELS} px · output ≤{p.worker_environment.CARD_OUTPUT_MAX_BYTES} B</p>
    <p className="text-xs">{Object.entries(counts).map(([k, v]) => `${k}: ${v}`).join(" · ") || t.none}</p>
    {data.mp4.map(job => <p className="break-all text-xs" key={job.id}>MP4 · {job.id} · {c.user}: {job.owner_user_id} · {c.order}: {job.order_id} · {job.status} · {job.error_code ?? "—"} · RunPod {ms(job.provider_execution_ms)} (+{ms(job.provider_delay_ms)}) · {job.cost_usd === null ? t.cost : `$${job.cost_usd}`} · R2 {job.r2} · B2 {job.b2} · {t.deadline}: {job.purge_after ?? "—"} · {t.delivered}: {job.delivered_at ?? "—"}</p>)}
    <Mp4RecoveryList data={data} onSaved={onSaved} />
  </div>;
}
