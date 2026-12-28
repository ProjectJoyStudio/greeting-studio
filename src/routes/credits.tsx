import { createFileRoute } from "@tanstack/react-router";

import { CreditBalanceBreakdown } from "@/components/credits/CreditBalanceBreakdown";
import { CreditPurchaseShowcase } from "@/components/credits/CreditPurchaseShowcase";
import { SiteLayout } from "@/components/site/SiteLayout";
import { useI18n } from "@/lib/i18n";
import joyLogo from "@/assets/project-joy-logo.png.asset.json";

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
      <section className="credit-purchase-page relative isolate overflow-hidden">
        <div className="credit-ribbon credit-ribbon-left" aria-hidden />
        <div className="credit-ribbon credit-ribbon-right" aria-hidden />

        <div className="relative mx-auto w-full max-w-[1160px] px-4 pb-12 pt-5 sm:px-6 lg:px-8">
          <header className="mx-auto max-w-4xl text-center">
            <img src={joyLogo.url} alt="Project Joy" width={691} height={690} fetchPriority="high" className="credit-brand mx-auto size-28 object-contain sm:size-36" />
            <h1 className="credit-page-title font-display text-4xl font-semibold tracking-tight sm:text-5xl lg:text-6xl">
              {t("credits_page_title")}
            </h1>
            <p className="credit-rate mt-3 inline-flex rounded-full px-6 py-1 font-display text-xl font-semibold sm:text-2xl">
              {t("credits_rate")}
            </p>
            <p className="mx-auto mt-3 max-w-2xl text-sm text-credit-muted">{t("credits_page_sub")}</p>
          </header>

          <CreditBalanceBreakdown className="mx-auto mt-6 max-w-3xl" />
          <CreditPurchaseShowcase />

          <p className="mx-auto mt-4 max-w-3xl text-center text-sm text-credit-muted">
            {t("credits_payment_unavailable")}
          </p>
        </div>
      </section>
    </SiteLayout>
  );
}
