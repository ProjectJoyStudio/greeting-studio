import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { getAdministrativeCardMusicHistory } from "@/lib/admin/card-recovery.functions";
import { musicCopy } from "@/lib/music/ui-copy";
import { MusicHistory } from "@/components/music/MusicHistory";
export function OrderMusicHistory({ ownerId, sessionKey }: { ownerId: string; sessionKey: string }) {
  const { lang } = useI18n(); const c = musicCopy(lang);
  const load = useServerFn(getAdministrativeCardMusicHistory);
  const query = useQuery({ queryKey: ["admin-order-music", ownerId, sessionKey], queryFn: () => load({ data: { ownerId, sessionKey } }), retry: false });
  return <div className="mt-5 border-t border-border pt-4">{query.isPending && <p>…</p>}{query.isError && <div role="alert"><p className="text-sm text-destructive">{c.error}</p><Button variant="outline" onClick={() => void query.refetch()}>{c.retry}</Button></div>}{query.data && (query.data.financial ? <MusicHistory items={query.data.items} admin /> : <div className="space-y-2"><h3 className="font-medium">{c.history}</h3>{!query.data.items.length && <p>{c.empty}</p>}{query.data.items.map(item => <div key={item.id} className="space-y-1 rounded-md border border-border p-2 text-xs"><p className="font-medium">{item.title}</p><p>{new Date(item.createdAt).toLocaleString(lang)} · {c.status}: {item.status}</p><p>{item.kind === "vocal" ? c.vocal : c.instrumental} · {item.language} · {item.duration ?? "—"}</p><p>{item.selected ? c.selected : c.unselected}{item.includedInMp4 ? ` · ${c.included}` : ""}</p><p>R2: {item.primary} · B2: {item.backup}</p>{item.url && <audio controls preload="none" src={item.url} className="h-10 w-full" />}</div>)}</div>)}</div>;
}
