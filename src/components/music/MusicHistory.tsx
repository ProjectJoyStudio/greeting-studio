import { useI18n } from "@/lib/i18n";
import { musicCopy } from "@/lib/music/ui-copy";
import type { MusicHistoryItem } from "@/lib/music/operations";
import { Button } from "@/components/ui/button";

export function MusicHistory({ items, onSelect, admin = false }: { items: MusicHistoryItem[]; onSelect?: (id: string) => void; admin?: boolean }) {
  const { lang } = useI18n();
  const c = musicCopy(lang);
  const fmt = (date: string) => new Date(date).toLocaleString(lang, { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "short" });
  return <div className="space-y-3"><h3 className="font-medium">{c.history}</h3>{!items.length && <p className="text-sm text-muted-foreground">{c.empty}</p>}{items.map(item => <article key={item.id} className="min-w-0 space-y-2 rounded-md border border-border p-3 text-xs">
    <p className="break-words text-sm font-medium">{item.title}</p>
    {admin && <><p className="break-all font-mono">{item.product} · {item.id}</p><p>#{item.sequence ?? "—"} · {item.repeat === null ? "—" : item.repeat ? c.repeatGen : c.firstGen}{item.attempts.length > 1 ? ` · ${c.fallback}` : ""} · {c.price}: {item.priceSnapshot ?? "—"}</p><p className="break-all">{c.user}: {item.ownerId} · {c.order}: {item.orderId ?? c.draft}</p><p className="break-all">{item.bucket ?? "—"} · {item.path ?? "—"}</p><p>{c.retry}: {fmt(item.retryAt)} · {c.refunded}: {item.refundState} {item.refundError ?? ""}</p></>}
    <p>{fmt(item.createdAt)} · {item.kind === "vocal" ? c.vocal : c.instrumental} · {item.language}</p>
    <p>{c.status}: {item.status} {item.error ? `· ${item.error}` : ""}</p>
    <p>{item.selected ? c.selected : c.unselected}{item.includedInMp4 ? ` · ${c.included}` : ""} · {item.duration !== null ? `${item.duration.toFixed(1)} s` : "—"}</p>
    <p>R2: {item.primary} · B2: {item.checksumVerified ? "VERIFIED" : item.backup} · SHA-256: {item.checksumVerified ? "✓" : "—"}</p>
    <p>{c.deadline}: {item.deadline ? fmt(item.deadline) : c.noDeadline}</p>
    <p>{c.charged}: {item.charged} · {c.refunded}: {item.refunded}{admin ? ` · ${c.cost}: ${item.costUsd === null ? c.unknown : `$${item.costUsd}`}` : ""}</p>
    {item.url && <audio controls preload="none" src={item.url} className="h-10 w-full max-w-full" />}
    {onSelect && item.status === "succeeded" && item.url && item.refundState !== "refunded" && <Button size="sm" variant="outline" disabled={item.selected} onClick={() => onSelect(item.id)}>{c.choose}</Button>}
    {admin && <details><summary className="cursor-pointer">{c.provider}</summary><ul className="mt-2 space-y-2">{item.attempts.map(a => <li key={a.number} className="break-words">#{a.number} · {a.provider} · {a.model} · {a.status}<br />{fmt(a.createdAt)} · {a.taskId ?? "—"} · {a.costUsd === null ? c.unknown : `$${a.costUsd}`}{a.error ? ` · ${a.error}` : ""}</li>)}</ul></details>}
  </article>)}</div>;
}
