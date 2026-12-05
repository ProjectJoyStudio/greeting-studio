import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { getOrderMusicHistory } from "@/lib/music/operations.functions";
import { musicCopy } from "@/lib/music/ui-copy";
import { MusicHistory } from "@/components/music/MusicHistory";
export function OrderMusicHistory({ ownerId, sessionKey }: { ownerId: string; sessionKey: string }) {
  const { lang } = useI18n(); const c = musicCopy(lang);
  const load = useServerFn(getOrderMusicHistory);
  const query = useQuery({ queryKey: ["admin-order-music", ownerId, sessionKey], queryFn: () => load({ data: { ownerId, sessionKey } }), retry: false });
  return <div className="mt-5 border-t border-border pt-4">{query.isPending && <p>…</p>}{query.isError && <div role="alert"><p className="text-sm text-destructive">{c.error}</p><Button variant="outline" onClick={() => void query.refetch()}>{c.retry}</Button></div>}{query.data && <MusicHistory items={query.data} admin />}</div>;
}
