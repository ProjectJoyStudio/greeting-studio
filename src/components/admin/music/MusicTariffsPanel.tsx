import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getMusicTariffsAdmin, saveMusicTariff } from "@/lib/music/operations.functions";
import { musicCopy } from "@/lib/music/ui-copy";
import type { MusicTariff } from "@/lib/music/operations";

export function MusicTariffsPanel() {
  const load = useServerFn(getMusicTariffsAdmin);
  const query = useQuery({ queryKey: ["admin-music-tariffs"], queryFn: () => load(), retry: false });
  const { lang } = useI18n(); const c = musicCopy(lang);
  return <section className="space-y-4 border-t border-border pt-5"><h2 className="text-lg font-semibold">{c.music}</h2>{query.isPending && <p>…</p>}{query.isError && <div role="alert"><p className="text-destructive">{c.error}</p><Button variant="outline" onClick={() => void query.refetch()}>{c.retry}</Button></div>}{query.data && <><p className="text-sm text-muted-foreground">{query.data.runtime.generation_enabled ? c.offline : c.pending}</p><div className="grid gap-6 md:grid-cols-2">{(["instrumental", "vocal"] as const).map(kind => <TariffEditor key={`${kind}-${JSON.stringify(query.data.tariffs[kind])}`} kind={kind} tariff={query.data.tariffs[kind]} onSaved={() => void query.refetch()} />)}</div></>}</section>;
}
function TariffEditor({ kind, tariff, onSaved }: { kind: "instrumental" | "vocal"; tariff: MusicTariff; onSaved: () => void }) {
  const { lang } = useI18n(); const c = musicCopy(lang);
  const save = useServerFn(saveMusicTariff);
  const [values, setValues] = useState({ price: tariff.price === null ? "" : String(tariff.price), attempts: tariff.attempts === null ? "" : String(tariff.attempts), seconds: tariff.seconds === null ? "" : String(tariff.seconds) });
  const [enabled, setEnabled] = useState(tariff.enabled);
  const [busy, setBusy] = useState(false);
  return <form className="space-y-3" onSubmit={async e => { e.preventDefault(); if (busy) return; setBusy(true); try { await save({ data: { kind, price: values.price === "" ? null : Number(values.price), attempts: values.attempts === "" ? null : Number(values.attempts), seconds: values.seconds === "" ? null : Number(values.seconds), enabled } }); onSaved(); toast.success(c.save); } catch (e) { toast.error(e instanceof Error ? e.message : c.error); } finally { setBusy(false); } }}>
    <h3 className="font-medium">{c[kind]}</h3>{(["price", "attempts", "seconds"] as const).map(key => <label key={key} className="grid gap-1 text-sm">{c[key]}<Input type="number" min={key === "price" ? 0 : 1} step={1} max={key === "seconds" ? 3600 : undefined} placeholder={c.notSet} value={values[key]} onChange={e => setValues(v => ({ ...v, [key]: e.target.value }))} /></label>)}
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} />{c.available}</label><Button type="submit" disabled={busy || (enabled && Object.values(values).some(v => v === ""))}>{c.save}</Button>
  </form>;
}
