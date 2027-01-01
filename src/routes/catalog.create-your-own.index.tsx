import { createFileRoute } from "@tanstack/react-router";

import { SiteLayout } from "@/components/site/SiteLayout";
import { PageHeader } from "@/components/site/PageHeader";
import { Breadcrumbs } from "@/components/site/Breadcrumbs";
import { PublicCategoryButtons, CREATE_YOUR_OWN } from "@/components/catalog/PublicCategoryButtons";
import { TemplateGrid } from "@/components/catalog/TemplateGrid";
import { useI18n } from "@/lib/i18n";
import { editorText } from "@/lib/card-editor/i18n";

export const Route = createFileRoute("/catalog/create-your-own/")({
  validateSearch: (search: Record<string, unknown>): { group?: string } => {
    const group = search["group"];
    return typeof group === "string" && group ? { group: group.slice(0, 80) } : {};
  },
  head: () => ({
    meta: [
      { title: "Create Your Own Card — Project Joy" },
      { name: "description", content: "Pick a template, add your own photos and greeting, and download or share your free personalized card." },
      { property: "og:title", content: "Create Your Own Card — Project Joy" },
      { property: "og:description", content: "Free personalized greeting cards with your own photos and text — no registration." },
      { property: "og:type", content: "website" },
      { property: "og:url", content: "/catalog/create-your-own" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "/catalog/create-your-own" }],
  }),
  component: CreateYourOwnPage,
});

function CreateYourOwnPage() {
  const { t, lang } = useI18n();
  const { group } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <SiteLayout>
      <PageHeader eyebrow={t("nav_catalog")} title={editorText("category", lang)} subtitle={editorText("subtitle", lang)}>
        <div className="flex flex-col gap-4">
          <Breadcrumbs items={[{ label: t("bc_home"), to: "/" }, { label: t("nav_catalog"), to: "/catalog" }, { label: editorText("category", lang) }]} />
          <PublicCategoryButtons selected={CREATE_YOUR_OWN} />
        </div>
      </PageHeader>
      <section className="mx-auto max-w-7xl px-5 py-12 lg:px-8">
        <TemplateGrid group={group ?? ""} onGroup={(slug) => void navigate({ to: ".", search: slug ? { group: slug } : {}, replace: true })} />
      </section>
    </SiteLayout>
  );
}
