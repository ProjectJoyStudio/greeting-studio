import { createFileRoute } from "@tanstack/react-router";
import { Bell } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { listStorageNotifications, markStorageNotificationRead } from "@/lib/memory-book/auto-renewal.functions";

import { DashboardPageHeader } from "@/components/dashboard/DashboardLayout";
import { useI18n } from "@/lib/i18n";

export const Route = createFileRoute("/dashboard/notifications")({
  head: () => ({ meta: [
    { title: "Notifications — Project Joy" },
    { name: "description", content: "Your Memory Book storage reminders and renewal updates." },
    { property: "og:title", content: "Notifications — Project Joy" },
    { property: "og:description", content: "Your Memory Book storage reminders and renewal updates." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
    { name: "robots", content: "noindex" },
  ] }),
  component: NotificationsPage,
});

function NotificationsPage() {
  const { t, lang } = useI18n();
  const fetch = useServerFn(listStorageNotifications);
  const mark = useServerFn(markStorageNotificationRead);
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["storage-notifications"], queryFn: () => fetch(), refetchInterval: 60000 });
  return (
    <div>
      <DashboardPageHeader titleKey="notif_title" subtitleKey="notif_sub" />
      {query.isError ? <p role="alert" className="text-destructive">{t("mbar_failed")}</p> : query.isLoading ? <p>{t("mb_admin_loading")}</p> : query.data?.notifications.length ? <ul className="space-y-4">{query.data.notifications.map(n => {
        const p = (n.payload ?? {}) as Record<string, unknown>;
        const kind = n.notification_type.replace(/^memory_book_/, "");
        const vars = { expiry: p["expires_at"] ? new Date(String(p["expires_at"])).toLocaleString(lang) : "—", reserveUntil: p["reserve_until"] ? new Date(String(p["reserve_until"])).toLocaleString(lang) : "—", price: p["price"] ?? "—", balance: p["balance"] ?? "—", days: p["days"] ?? "—" };
        const text = Object.entries(vars).reduce((s,[k,v])=>s.replaceAll(`{${k}}`,String(v)),t(["reserve", "reserve_ending", "restored", "restoration_failed"].includes(kind) ? `mbr_notice_${kind}` : `mbar_${kind}`));
        return <li key={n.id} className="min-w-0 border-b border-border py-4">
          <p className="text-sm text-muted-foreground">{new Date(n.created_at).toLocaleString(lang)}{!n.read_at && ` · ${t("mbar_unread")}`}</p>
          <h2 className="mt-1 break-words font-semibold">{t("mbd_finished")} · {String(p["title"] ?? "")}</h2>
          <p className="mt-2 text-sm">{text}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t("mbar_expiry")}: {p["expires_at"] ? new Date(String(p["expires_at"])).toLocaleString(lang) : "—"} · {t("mbar_title")}: {t(p["enabled"] ? "mbar_on" : "mbar_off")}</p>
          {kind === "reminder" && <p className="text-sm">{t(p["action_required"] !== false ? "mbar_action" : "mbar_no_action")}{p["price"] !== null && p["price"] !== undefined && ` · ${t("mbar_price")}: ${String(p["price"])}`}</p>}
          {kind === "success" && <p className="text-sm">{t("mbar_charged")}: {String(p["price"] ?? "—")}</p>}
          <div className="mt-3 flex flex-wrap gap-2"><Button asChild variant="outline"><Link to="/dashboard/memory-books/storage">{t("mbd_storage")}</Link></Button>
          {kind === "insufficient_credits" && <Button asChild><Link to="/dashboard/credits">{t("mbar_balance")}</Link></Button>}
          {!n.read_at && <Button variant="outline" className="h-auto min-h-11 whitespace-normal" onClick={()=>void mark({data:{id:n.id}}).then(()=>client.invalidateQueries({queryKey:["storage-notifications"]}))}>{t("mbar_mark_read")}</Button>}</div>
        </li>;
      })}</ul> : <div className="p-10 text-center">
        <span className="grid h-12 w-12 place-items-center rounded-full bg-secondary text-primary">
          <Bell className="h-5 w-5" />
        </span>
        <p className="mt-4 text-sm text-muted-foreground">{t("notif_empty")}</p>
      </div>}
    </div>
  );
}