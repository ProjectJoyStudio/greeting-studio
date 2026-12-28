import { createFileRoute } from "@tanstack/react-router";

import { CreditBalanceBreakdown } from "@/components/credits/CreditBalanceBreakdown";
import { CreditPurchaseShowcase } from "@/components/credits/CreditPurchaseShowcase";
import { SiteLayout } from "@/components/site/SiteLayout";
import { useI18n } from "@/lib/i18n";

export const Route = createFileRoute("/credits")({
  head: () => ({
    meta: [
      { title: "Buy credits — Project Joy" },
      {
        name: "description",
        content: "Choose fixed or custom JOY Credit quantities at €0.50 per credit.",
      },
      { property: "og:title", content: "Buy credits — Project Joy" },
      {
        property: "og:description",
        content: "Choose fixed or custom JOY Credit quantities for Project Joy gifts.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: CreditsPurchasePage,
});

function CreditsPurchasePage() {
  const { t } = useI18n();

  return (
    <SiteLayout>
      <section className="relative isolate overflow-hidden">
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-96 bg-gold/10" />
        <div aria-hidden className="pointer-events-none absolute -right-24 top-16 -z-10 h-64 w-64 rounded-full border border-gold/20" />
        <div aria-hidden className="pointer-events-none absolute -left-32 top-40 -z-10 h-72 w-72 rounded-full border border-gold/15" />

        <div className="mx-auto w-full max-w-7xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
          <header className="mx-auto max-w-3xl text-center">
            <p className="text-xs font-semibold uppercase tracking-[0.28em] text-primary">{t("brand")}</p>
            <h1 className="mt-4 font-display text-4xl font-semibold tracking-tight sm:text-5xl lg:text-6xl">
              {t("credits_page_title")}
            </h1>
            <p className="mx-auto mt-4 max-w-2xl text-base text-muted-foreground">{t("credits_page_sub")}</p>
            <p className="mt-6 inline-flex rounded-full border border-gold/50 bg-card/80 px-4 py-2 text-sm font-semibold text-primary shadow-sm">
              {t("credits_rate")}
            </p>
          </header>

          <CreditBalanceBreakdown className="mx-auto mt-8 max-w-3xl border-gold/30 bg-card/80" />
          <CreditPurchaseShowcase />

          <p className="mx-auto mt-8 max-w-3xl text-center text-sm text-muted-foreground">
            {t("credits_payment_unavailable")}
          </p>
        </div>
      </section>
    </SiteLayout>
  );
}
