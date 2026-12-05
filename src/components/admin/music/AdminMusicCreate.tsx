import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { listAdminMusicDrafts, publishAdminMusicDraft, discardAdminMusicDraft } from "@/lib/admin/music/create.functions";
import { getAdminMusicOperations, requestAdminSong } from "@/lib/music/operations.functions";
import { MusicBriefForm } from "@/components/music/MusicBriefForm";
import { MusicHistory } from "@/components/music/MusicHistory";
import { musicCopy } from "@/lib/music/ui-copy";
import type { MusicBrief } from "@/lib/music/operations";

export function AdminMusicCreate({ onPublished }: { onPublished: () => void }) {
  const { lang, t } = useI18n(); const c = musicCopy(lang);
  const list = useServerFn(listAdminMusicDrafts);
  const operations = useServerFn(getAdminMusicOperations);
  const start = useServerFn(requestAdminSong);
  const publish = useServerFn(publishAdminMusicDraft);
  const discard = useServerFn(discardAdminMusicDraft);
  const drafts = useQuery({ queryKey: ["admin-music-drafts"], queryFn: () => list(), retry: false });
  const history = useQuery({ queryKey: ["admin-music-operations"], queryFn: () => operations(), retry: false, refetchInterval: query => query.state.data?.history.some(item => ["queued", "submitting", "processing", "saving"].includes(item.status)) ? 5000 : false });
  const completedIds = history.data?.history.filter(h => h.status === "succeeded").map(h => h.id).join(",");
  useEffect(() => { if (completedIds) void drafts.refetch(); }, [completedIds]);
  const [kind, setKind] = useState<"instrumental" | "vocal">("instrumental");
  const [busy, setBusy] = useState(false);
  const [rights, setRights] = useState<Record<string, boolean>>({});
  const requestKey = useRef<string | null>(null);
  async function generate(brief: MusicBrief) {
    if (busy || !history.data?.runtime.generation_enabled) return;
    setBusy(true); requestKey.current ??= crypto.randomUUID();
    try { await start({ data: { requestKey: requestKey.current, brief } }); requestKey.current = null; await history.refetch(); }
    catch (e) { toast.error(e instanceof Error ? e.message : c.error); }
    finally { setBusy(false); }
  }
  return <section className="space-y-5 border-t border-border pt-5"><h2 className="font-display text-lg font-semibold">{t("mus_admin_create_title")}</h2>
    <div className="flex flex-wrap gap-3">{(["instrumental", "vocal"] as const).map(k => <label key={k} className="flex items-center gap-2 text-sm"><input type="radio" checked={kind === k} name="admin-music-kind" onChange={() => setKind(k)} />{c[k]}</label>)}</div>
    <MusicBriefForm key={kind} kind={kind} busy={busy} ready={history.data?.runtime.generation_enabled === true} maximumSeconds={3600} price={null} onGenerate={generate} />
    {(drafts.isError || history.isError) && <div role="alert" className="space-y-2 text-sm text-destructive"><p>{c.error}</p><Button variant="outline" onClick={() => { void drafts.refetch(); void history.refetch(); }}>{c.retry}</Button></div>}
    <h3 className="font-medium">{t("mus_admin_drafts")}</h3>{drafts.data?.drafts.map(d => <article key={d.id} className="space-y-3 rounded-md border border-border p-3">
      <p className="break-words text-sm font-medium">{d.title}</p><p className="text-xs text-muted-foreground">{d.kind === "vocal" ? c.vocal : c.instrumental} · {d.language ?? "—"}</p>
      {d.url && <audio controls preload="none" src={d.url} className="h-10 w-full" />}
      {d.generated && <label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={rights[d.id] === true} onChange={e => setRights(r => ({ ...r, [d.id]: e.target.checked }))} /><span>{c.rights}</span></label>}
      <div className="flex flex-wrap gap-2"><Button size="sm" disabled={busy || (d.generated && !rights[d.id])} onClick={async () => { setBusy(true); try { const r = await publish({ data: { draftId: d.id, title: d.title, category: d.category, distributionRightsConfirmed: rights[d.id] === true } }); if (!r.ok) throw new Error(t("mus_admin_create_failed")); await drafts.refetch(); onPublished(); } catch (e) { toast.error(e instanceof Error ? e.message : c.error); } finally { setBusy(false); } }}>{t("mus_admin_publish")}</Button>
      <Button size="sm" variant="outline" disabled={busy} onClick={async () => { setBusy(true); try { const r = await discard({ data: { draftId: d.id } }); if (!r.ok) throw new Error(c.error); await drafts.refetch(); } catch (e) { toast.error(e instanceof Error ? e.message : c.error); } finally { setBusy(false); } }}>{t("mus_admin_discard")}</Button></div>
    </article>)}
    {history.data && <MusicHistory items={history.data.history} admin />}
  </section>;
}
