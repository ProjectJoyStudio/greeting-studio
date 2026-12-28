import { createFileRoute } from "@tanstack/react-router";
import { Send, CalendarClock, FileText, Coins } from "lucide-react";

import { DashboardPageHeader } from "@/components/dashboard/DashboardLayout";
import { FirstFreeStatusCard } from "@/components/account/FirstFreeStatusCard";
import { useCreditBalance } from "@/lib/credits/useCreditBalance";
import { useI18n } from "@/lib/i18n";
import { CharityBox } from "@/components/charity/CharityBox";
import { DonationHistory } from "@/components/charity/DonationHistory";

export const Route = createFileRoute("/dashboard/")({
  component: DashboardHome,
});

function DashboardHome() {
  const { t } = useI18n();
  // The same shared wallet read as the rest of the site.
  const { total } = useCreditBalance();
  const stats = [
    { key: "dash_stat_sent", icon: Send },
    { key: "dash_stat_scheduled", icon: CalendarClock },
    { key: "dash_stat_drafts", icon: FileText },
    { key: "dash_stat_credits", icon: Coins },
  ] as const;
  return (
    <div>
      <DashboardPageHeader titleKey="dash_title" subtitleKey="dash_sub" />
      <div className="mb-6">
        <FirstFreeStatusCard />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {stats.map(({ key, icon: Icon }) => (
          <div
            key={key}
            className="rounded-2xl border border-border/60 bg-card/70 p-4 backdrop-blur"
          >
            <Icon className="h-4 w-4 text-primary/70" />
            <div className="mt-3 font-display text-2xl font-semibold tracking-tight text-foreground">
              {key === "dash_stat_credits" ? total : 0}
            </div>
            <div className="text-xs uppercase tracking-wider text-muted-foreground">
              {key === "dash_stat_credits" ? t("credits_balance") : t(key)}
            </div>
          </div>
        ))}
      </div>
      <CharityBox returnTo="/dashboard" className="mt-6" />
      <DonationHistory className="mt-4" />
      <section className="mt-8 rounded-2xl border border-border/60 bg-card/70 p-6 backdrop-blur">
        <h2 className="font-display text-lg font-semibold tracking-tight text-foreground">
          {t("dash_recent")}
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">{t("dash_empty")}</p>
      </section>
    </div>
  );
}