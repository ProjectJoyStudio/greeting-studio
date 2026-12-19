import type { ReactNode } from "react";
import { createFileRoute, Link, type ErrorComponentProps, useRouter } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";

import { ReportCard } from "@/components/charity/ReportCard";
import { PageHeader } from "@/components/site/PageHeader";
import { SiteLayout } from "@/components/site/SiteLayout";
import { PUBLIC_REPORT_PAGE_SIZE, pageCount } from "@/lib/charity/admin-model";
import { textIn } from "@/lib/charity/model";
import { charityReportsQuery } from "@/lib/charity/public-state";
import { useI18n } from "@/lib/i18n";

const TITLE = "Where the help was directed — Project Joy";
const DESCRIPTION = "Public reports about the real transfers Project Joy has made to charitable foundations from the JOY Charity Box.";

// The one public page with the charity reports. Open without registration; only published reports are returned.
export const Route = createFileRoute("/charity-reports")({
  // The first page has no page number in its address.
  validateSearch: (search: Record<string, unknown>): { page?: number } => {
    const page = Number(search["page"]);
    return Number.isInteger(page) && page > 1 && page <= 100_000 ? { page } : {};
  },
  loaderDeps: ({ search }) => ({ page: search.page ?? 1 }),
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
  loader: ({ context, deps }) => context.queryClient.ensureQueryData(charityReportsQuery(deps.page)),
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

/** Compact page controls: previous, position, next. Every published report stays reachable. */
function ReportPages({ page, pages }: { page: number; pages: number }) {
  const { t } = useI18n();
  if (pages <= 1 && page <= 1) return null;
  const step = "inline-flex min-h-10 items-center rounded-full border border-border/70 bg-card px-4 text-sm font-medium text-foreground";
  const off = `${step} pointer-events-none opacity-40`;
  const target = (n: number) => (n > 1 ? { page: n } : {});
  const previous = Math.min(page - 1, pages);
  return (
    <nav aria-label={t("charity_pages_label")} className="mt-6 flex flex-wrap items-center justify-between gap-3">
      {page > 1 ? <Link to="/charity-reports" search={target(previous)} className={step}>{t("charity_page_prev")}</Link>
        : <span aria-disabled="true" className={off}>{t("charity_page_prev")}</span>}
      <span className="text-sm text-muted-foreground">{t("charity_page")} {Math.min(page, pages)} / {pages}</span>
      {page < pages ? <Link to="/charity-reports" search={target(page + 1)} className={step}>{t("charity_page_next")}</Link>
        : <span aria-disabled="true" className={off}>{t("charity_page_next")}</span>}
    </nav>
  );
}

function CharityReportsPage() {
  const { t, lang } = useI18n();
  const page = Route.useSearch().page ?? 1;
  const { data } = useSuspenseQuery(charityReportsQuery(page));
  const pages = pageCount(data.total, PUBLIC_REPORT_PAGE_SIZE);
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

      {data.total === 0 ? (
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
      <ReportPages page={page} pages={pages} />
    </ReportsFrame>
  );
}
