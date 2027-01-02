import { createFileRoute } from "@tanstack/react-router";
import { Search } from "lucide-react";
import { useState } from "react";

import { SiteLayout } from "@/components/site/SiteLayout";
import { PageHeader } from "@/components/site/PageHeader";
import { CatalogGrid } from "@/components/catalog/CatalogGrid";
import { useI18n } from "@/lib/i18n";
import { PublicCategoryButtons } from "@/components/catalog/PublicCategoryButtons";
import { usePublicCardPages } from "@/lib/catalog/usePublicCards";

export const Route = createFileRoute("/catalog/")({
  head: () => ({
    meta: [
      { title: "Greeting Catalog — Project Joy" },
      { name: "description", content: "Browse hundreds of premium digital greeting designs across every occasion." },
      { property: "og:title", content: "Greeting Catalog — Project Joy" },
      { property: "og:description", content: "Browse premium digital greeting designs by occasion, style, and language." },
      { property: "og:type", content: "website" },
      { property: "og:url", content: "/catalog" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "/catalog" }],
  }),
  component: CatalogIndexPage,
});

function CatalogIndexPage() {
  const { t, lang } = useI18n();
  const [query, setQuery] = useState("");
  const catalog = usePublicCardPages({ query, lang });

  return (
    <SiteLayout>
      <PageHeader eyebrow={t("nav_catalog")} title={t("page_catalog_title")} subtitle={t("page_catalog_sub")}>
        <div className="flex flex-col gap-4">
          <div className="relative z-40 w-full max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("catalog_search_ph")}
              className="w-full rounded-full border border-border bg-card py-2 pl-9 pr-4 text-sm text-card-foreground shadow-sm outline-none transition placeholder:text-muted-foreground placeholder:opacity-100 focus:border-primary/50"
            />
          </div>
          <PublicCategoryButtons selected="all" />
        </div>
      </PageHeader>

      <section className="mx-auto max-w-7xl px-5 py-16 lg:px-8">
        <CatalogGrid
          cards={catalog.cards}
          dense
          loading={catalog.loading}
          error={catalog.error}
          onRetry={catalog.retry}
          hasMore={catalog.hasMore}
          loadingMore={catalog.loadingMore}
          moreError={catalog.moreError}
          onLoadMore={catalog.loadMore}
        />
      </section>
    </SiteLayout>
  );
}