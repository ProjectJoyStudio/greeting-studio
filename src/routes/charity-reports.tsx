import type { ReactNode } from "react";
import { createFileRoute, type ErrorComponentProps, useRouter } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";

import { ReportCard } from "@/components/charity/ReportCard";
import { PageHeader } from "@/components/site/PageHeader";
import { SiteLayout } from "@/components/site/SiteLayout";
import { textIn } from "@/lib/charity/model";
import { charityReportsQuery } from "@/lib/charity/public-state";
import { useI18n } from "@/lib/i18n";

const TITLE = "Where the help was directed — Project Joy";
const DESCRIPTION = "Public reports about the real transfers Project Joy has made to charitable foundations from the JOY Charity Box.";

// The one public page with the charity reports. Open without registration; only published reports are returned.
export const Route = createFileRoute("/charity-reports")({
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context }) => context.queryClient.ensureQueryData(charityReportsQuery),
  component: CharityReportsPage,
  errorComponent: ReportsError,
  notFoundComponent: () => <ReportsFrame><p className="text-sm text-muted-foreground">—</p></ReportsFrame>,
});

function ReportsFrame({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  return (
    <SiteLayout>
      <PageHeader eyebrow={t("charity_title")} title={t("charity_reports_title")} subtitle={t("charity_reports_sub")} />
      <section className="mx-auto max-w-4xl px-5 py-10 lg:px-8">{children}</section>
    </SiteLayout>
  );
}

function ReportsError({ reset }: ErrorComponentProps) {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <ReportsFrame>
      <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        <span>{t("charity_reports_error")}</span>
        <button
          type="button"
          onClick={() => { void router.invalidate(); reset(); }}
          className="min-h-9 font-medium text-primary underline-offset-4 hover:underline"
        >
          {t("charity_retry")}
        </button>
      </div>
    </ReportsFrame>
  );
}

function CharityReportsPage() {
  const { t, lang } = useI18n();
  const { data } = useSuspenseQuery(charityReportsQuery);
  const number = (value: number) => new Intl.NumberFormat(lang).format(value);
  const info = textIn(data.infos, lang);
  return (
    <ReportsFrame>
      {info ? <p className="mb-6 whitespace-pre-line text-sm leading-relaxed text-foreground/85">{info}</p> : null}
      {/* Lifetime totals in credits only: the money equivalent of collected credits is never shown publicly. */}
      <dl className="mb-6 grid grid-cols-2 gap-3">
        <div className="rounded-2xl border border-border/70 bg-card p-4">
          <dt className="text-xs uppercase tracking-wider text-muted-foreground">{t("charity_reports_total")}</dt>
          <dd className="mt-1 font-display text-2xl font-semibold text-foreground">{number(data.total_credits)}</dd>
        </div>
        <div className="rounded-2xl border border-border/70 bg-card p-4">
          <dt className="text-xs uppercase tracking-wider text-muted-foreground">{t("charity_reports_collections")}</dt>
          <dd className="mt-1 font-display text-2xl font-semibold text-foreground">{number(data.completed_collections)}</dd>
        </div>
      </dl>

      {data.reports.length === 0 ? (
        <p className="rounded-3xl border border-dashed border-border/70 bg-card/60 p-6 text-center text-sm text-muted-foreground">
          {t("charity_reports_empty")}
        </p>
      ) : (
        <div className="space-y-4">
          {data.reports.map((report) => (
            <ReportCard key={report.id} content={report.content} photoUrls={report.photo_urls} collections={report.collections} updatedAt={report.published_at} />
          ))}
        </div>
      )}
    </ReportsFrame>
  );
}
