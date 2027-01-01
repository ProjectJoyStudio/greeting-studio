import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useSuspenseInfiniteQuery } from "@tanstack/react-query";
import { WorkPreview } from "@/components/showcase/WorkPreview";
import { publicShowcaseOptions } from "@/lib/showcase/queries";
import { sw } from "@/lib/showcase/i18n";
import { ArrowRight, Play, Sparkles } from "lucide-react";

import { SiteLayout } from "@/components/site/SiteLayout";
import { PageHeader } from "@/components/site/PageHeader";
import { Breadcrumbs } from "@/components/site/Breadcrumbs";
import { useI18n } from "@/lib/i18n";
import { SHOWCASE_CATEGORIES, CATEGORY_LABELS, CATEGORY_DESTINATIONS, CATEGORY_CREATE, workTitle, type WorkCategory, type ShowcaseWork } from "@/lib/showcase/model";

export const Route = createFileRoute("/showcase")({
  head: () => ({
    meta: [
      { title: "What Project Joy Can Create — Showcase" },
      {
        name: "description",
        content:
          "Published greeting cards, Live Cards, personal video greetings and Memory Books from Project Joy.",
      },
      { property: "og:title", content: "What Project Joy Can Create" },
      {
        property: "og:description",
        content: "See what your gift could become, then create your own unique project.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  loader: ({ context }) => Promise.all(SHOWCASE_CATEGORIES.map((category) => context.queryClient.ensureInfiniteQueryData(publicShowcaseOptions(category)))),
  errorComponent: ShowcaseError,
  notFoundComponent: ShowcaseNotFound,
  component: ShowcasePage,
});

function ShowcaseError() {
  const { lang } = useI18n();
  return <SiteLayout><p className="mx-auto max-w-7xl px-5 py-12" role="alert">{sw(lang, "unavailable")}</p></SiteLayout>;
}

function ShowcaseNotFound() {
  const { lang } = useI18n();
  return <SiteLayout><p className="mx-auto max-w-7xl px-5 py-12" role="alert">{sw(lang, "unavailable")}</p></SiteLayout>;
}

function ShowcasePage() {
  const { t } = useI18n();
  return (
    <SiteLayout>
      <PageHeader eyebrow={t("showcase_nav")} title={t("showcase_title")} subtitle={t("showcase_sub")}>
        <Breadcrumbs items={[{ label: t("bc_home"), to: "/" }, { label: t("showcase_title") }]} />
      </PageHeader>
      <div className="mx-auto max-w-7xl px-5 pt-10 lg:px-8">
        <p className="rounded-2xl border border-border/70 bg-secondary/40 px-5 py-4 text-sm text-muted-foreground">{t("showcase_note")}</p>
      </div>
      {SHOWCASE_CATEGORIES.map((category) => <ShowcaseSection key={category} category={category} />)}
    </SiteLayout>
  );
}

function ShowcaseSection({ category }: { category: WorkCategory }) {
  const { t, lang } = useI18n();
  const query = useSuspenseInfiniteQuery(publicShowcaseOptions(category));
  const [open, setOpen] = useState<ShowcaseWork | null>(null);
  const works = query.data.pages.flatMap((page) => page.works);
  if (!works.length) return null;
  const create = <Link to={CATEGORY_DESTINATIONS[category]} className="inline-flex max-w-full items-center gap-2 rounded-full bg-gold-gradient px-4 py-2 text-sm font-medium text-primary-foreground shadow-warm">
    {t(CATEGORY_CREATE[category])}<ArrowRight className="h-3.5 w-3.5" />
  </Link>;
  return <section className="mx-auto max-w-7xl px-5 py-12 lg:px-8">
    <div className="flex items-center gap-3"><Sparkles className="h-4 w-4 text-primary" /><h2 className="font-display text-2xl font-semibold tracking-tight md:text-3xl">{t(CATEGORY_LABELS[category])}</h2></div>
    <div className="mt-7 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
      {works.map((work) => <article key={work.id} className="min-w-0 overflow-hidden rounded-3xl border border-border/70 bg-card transition hover:shadow-warm">
        <div className="showcase-media-surface relative grid h-44 min-w-0 place-items-center overflow-hidden">
          {work.imageUrl ? <img src={work.imageUrl} alt={workTitle(work, lang, t(CATEGORY_LABELS[category]))} loading="lazy" width={640} height={360} className="h-full min-h-0 w-full object-contain" /> : work.coverUrl ? <>
            <img src={work.coverUrl} alt={workTitle(work, lang, t(CATEGORY_LABELS[category]))} loading="lazy" width={640} height={360} className="h-full min-h-0 w-full object-contain" />
            <span aria-hidden="true" className="pointer-events-none absolute inset-0 grid place-items-center"><span className="grid h-12 w-12 place-items-center rounded-full border border-border/70 bg-card/90 shadow-warm"><Play className="h-5 w-5 text-primary" /></span></span>
          </> : <Play className="h-8 w-8 text-primary" />}
        </div>
        <div className="p-4"><div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setOpen(work)} className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-4 py-2 text-sm font-medium transition hover:border-primary/40"><Play className="h-3.5 w-3.5 text-primary" />{t("showcase_view")}</button>
          {create}
        </div></div>
      </article>)}
    </div>
    {query.hasNextPage && <button type="button" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()} className="mt-5 rounded-full border border-border px-4 py-2">{sw(lang, query.isFetchingNextPage ? "load" : "more")}</button>}
    {query.isFetchNextPageError && <p role="alert">{sw(lang, "unavailable")}</p>}
    {open && <WorkPreview key={open.id} id={open.id} title={workTitle(open, lang, t(CATEGORY_LABELS[category]))} {...(open.coverUrl ? { poster: open.coverUrl } : {})} onClose={() => setOpen(null)}>{create}</WorkPreview>}
  </section>;
}
