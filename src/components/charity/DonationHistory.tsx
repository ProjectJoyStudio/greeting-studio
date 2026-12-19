import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { loadMyDonationsFn } from "@/lib/charity/charity.functions";
import { MY_DONATIONS_KEY } from "@/lib/charity/public-state";
import { useAuth } from "@/lib/auth/AuthContext";
import { useI18n } from "@/lib/i18n";

const SHORT = 5;

/** The signed-in customer's own donations: date, credits and status, with the total of successful ones. */
export function DonationHistory({ className = "" }: { className?: string }) {
  const { t, lang } = useI18n();
  const { isAuthenticated } = useAuth();
  const load = useServerFn(loadMyDonationsFn);
  const [all, setAll] = useState(false);
  const history = useQuery({
    queryKey: MY_DONATIONS_KEY,
    queryFn: async () => {
      const result = await load();
      if (!result.ok) throw new Error("unavailable");
      return result;
    },
    enabled: isAuthenticated,
    staleTime: 30_000,
  });

  const number = (value: number) => new Intl.NumberFormat(lang).format(value);
  const items = history.data?.items ?? [];
  const shown = all ? items : items.slice(0, SHORT);

  return (
    <section className={`rounded-2xl border border-border/60 bg-card/70 p-5 backdrop-blur ${className}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="font-display text-lg font-semibold tracking-tight text-foreground">{t("charity_history_title")}</h2>
        {history.data ? (
          <p className="text-sm text-muted-foreground">
            {t("charity_history_total")}: <span className="font-semibold text-foreground">{number(history.data.total)}</span>
          </p>
        ) : null}
      </div>

      {history.isError ? (
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          <span role="alert">{t("charity_history_error")}</span>
          <button type="button" onClick={() => void history.refetch()} className="font-medium text-primary underline-offset-4 hover:underline">
            {t("charity_retry")}
          </button>
        </div>
      ) : history.data && items.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">{t("charity_history_empty")}</p>
      ) : items.length > 0 ? (
        <>
          <table className="mt-3 w-full text-left text-sm">
            <thead>
              <tr className="text-xs uppercase tracking-wider text-muted-foreground">
                <th className="py-1.5 pr-3 font-medium">{t("charity_history_date")}</th>
                <th className="py-1.5 pr-3 text-right font-medium">{t("charity_history_credits")}</th>
                <th className="py-1.5 text-right font-medium">{t("charity_history_status")}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((item) => (
                <tr key={item.id} className="border-t border-border/40">
                  <td className="py-2 pr-3 text-muted-foreground">{new Date(item.createdAt).toLocaleDateString(lang)}</td>
                  <td className="py-2 pr-3 text-right font-medium text-foreground">{number(item.credits)}</td>
                  <td className="py-2 text-right text-muted-foreground">
                    {t(item.status === "reversed" ? "charity_status_reversed" : "charity_status_completed")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {items.length > SHORT && !all ? (
            <button type="button" onClick={() => setAll(true)} className="mt-3 text-sm font-medium text-primary underline-offset-4 hover:underline">
              {t("charity_history_more")}
            </button>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
