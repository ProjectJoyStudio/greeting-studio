import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, type ErrorComponentProps } from "@tanstack/react-router";
import { CheckCircle2, Coins, ShoppingBag, TrendingUp, Users, Wallet } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { Lang } from "@/lib/i18n/types";
import { loadAdminOverviewFn } from "@/lib/admin/overview.functions";
import type { AdminMoneyMetric, AdminOverviewData } from "@/lib/admin/overview";

const adminOverviewQuery = queryOptions({
  queryKey: ["admin-overview"],
  queryFn: () => loadAdminOverviewFn(),
  staleTime: 60_000,
});

export const Route = createFileRoute("/admin/")({
  ssr: false,
  head: () => ({ meta: [
    { title: "Overview — Project Joy Admin" },
    { name: "robots", content: "noindex, nofollow" },
  ] }),
  loader: ({ context }) => context.queryClient.ensureQueryData(adminOverviewQuery),
  component: OverviewPage,
  errorComponent: OverviewError,
  notFoundComponent: () => <p className="text-sm text-muted-foreground">—</p>,
});

const METRICS = [
  { label: "admin_metric_active_orders", key: "activeOrders", icon: ShoppingBag },
  { label: "admin_metric_completed_orders", key: "completedOrders", icon: CheckCircle2 },
  { label: "admin_metric_users", key: "registeredUsers", icon: Users },
  { label: "admin_metric_credits_sold", key: "creditsSold", icon: Coins },
  { label: "admin_metric_revenue", key: "revenue", icon: TrendingUp },
  { label: "admin_metric_costs", key: "costs", icon: Wallet },
] as const;

function money(value: AdminMoneyMetric, lang: Lang): string {
  const format = (amount: string, currency: string) => new Intl.NumberFormat(lang, {
    style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(Number(amount));
  if (value.amounts.length === 0) return format("0", value.zeroCurrency);
  // Amounts of different currencies remain separate; no exchange rate is invented for a dashboard total.
  return value.amounts.map((line) => format(line.amount, line.currency)).join(" + ");
}

function OverviewError(_props: ErrorComponentProps) {
  const { t } = useI18n();
  return <p role="alert" className="text-sm text-muted-foreground">{t("admin_overview_unavailable")}</p>;
}

function OverviewPage() {
  const { t, lang } = useI18n();
  const { data } = useSuspenseQuery(adminOverviewQuery);
  const value = (key: keyof AdminOverviewData): string => {
    const metric = data[key];
    if (metric === null) return t("admin_overview_unavailable");
    if (typeof metric === "number") return new Intl.NumberFormat(lang).format(metric);
    return money(metric, lang);
  };
  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-[Fraunces] text-3xl font-semibold text-foreground">
          {t("admin_overview_title")}
        </h1>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {METRICS.map(({ label, key, icon: Icon }) => (
          <div
            key={key}
            className="rounded-2xl border border-border/60 bg-card/80 p-5 shadow-sm backdrop-blur"
          >
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {t(label)}
              </span>
              <Icon className="h-4 w-4 shrink-0 text-primary/70" />
            </div>
            <div className="mt-3 break-words font-[Fraunces] text-3xl font-semibold leading-tight text-foreground">
              {value(key)}
            </div>
            {key === "completedOrders" && data.historicalMissingAccountOrders !== null && data.historicalMissingAccountOrders > 0 && (
              <p className="mt-2 text-xs text-muted-foreground">
                {t("admin_completed_missing_accounts")} {new Intl.NumberFormat(lang).format(data.historicalMissingAccountOrders)}
              </p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
