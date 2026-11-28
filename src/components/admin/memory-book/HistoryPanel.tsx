import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";

import { useI18n } from "@/lib/i18n";
import {
  adminMemoryBookHistory,
  type AdminActionRow,
} from "@/lib/memory-book/admin-books.functions";

/** What administrators changed in the Memory Book storage area. */
export function MemoryBookHistoryPanel() {
  const { t, lang } = useI18n();
  const read = useServerFn(adminMemoryBookHistory);
  const [entries, setEntries] = useState<AdminActionRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    read({ data: { limit: 100 } })
      .then((res) => {
        if (active) setEntries(res.entries);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [read]);

  return (
    <section className="border-y border-border py-5">
      <h2 className="font-display text-lg font-semibold">{t("mba_history_title")}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{t("mba_history_hint")}</p>
      {loading ? (
        <p className="mt-4 text-sm text-muted-foreground">{t("mb_admin_loading")}</p>
      ) : entries.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">{t("mba_history_empty")}</p>
      ) : (
        <ul className="mt-4 space-y-2 text-sm">
          {entries.map((e) => (
            <li key={e.id} className="rounded-lg border border-border/50 p-3">
              <div className="flex flex-wrap justify-between gap-2">
                <span className="font-medium">{["access_extended", "tariffs_updated", "offer_updated", "default_retention_updated"].includes(e.action.replace("memory_book.", "")) ? t(`mba_action_${e.action.replace("memory_book.", "")}`) : e.action}</span>
                <span className="text-xs text-muted-foreground">
                  {new Date(e.createdAt).toLocaleString(lang)}
                </span>
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                {e.actorEmail ?? "—"}
                {e.entityId ? ` · ${e.entityId}` : ""}
              </div>
              {e.action === "memory_book.access_extended" && e.next ? <SupportHistory data={e.next} /> : e.next && (
                <pre className="mt-1 overflow-x-auto text-[11px] text-muted-foreground">
                  {e.next}
                </pre>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function SupportHistory({ data }: { data: string }) {
  const { t, lang } = useI18n();
  try {
    const value = JSON.parse(data) as Record<string, unknown>;
    const date = (v: unknown) => typeof v === "string" ? new Date(v).toLocaleString(lang) : "—";
    return <dl className="mt-2 space-y-1 break-words text-xs">
      <div>{t("mba_current")}: {date(value.previous)}</div>
      <div>{t("mba_support_new")}: {date(value.expiresAt)}</div>
      <div>{t("mba_support_period")}: {t(value.durationDays === 7 ? "mba_period_week" : value.durationMonths === 1 ? "mba_period_month" : value.durationMonths === 6 ? "mba_period_half_year" : "mba_period_year")}</div>
      <div>{t("mba_support_reason")}: {String(value.reason ?? "")}</div>
      <div>{t("mba_col_user")}: {String(value.customerId ?? "")}</div>
      <div>{t("mba_support_title")}</div>
    </dl>;
  } catch { return null; }
}
