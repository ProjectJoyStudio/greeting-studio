import { createFileRoute } from "@tanstack/react-router";

import { SiteLayout } from "@/components/site/SiteLayout";
import { ArrowRight } from "lucide-react";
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
      <section className="border-b border-border/60 bg-warm-gradient">
        <div className="mx-auto max-w-7xl px-5 py-6 lg:px-8">
          <Breadcrumbs items={[{ label: t("bc_home"), to: "/" }, { label: t("nav_catalog"), to: "/catalog" }, { label: editorText("category", lang) }]} />
          <h1 className="mt-4 font-display text-2xl font-semibold sm:text-3xl">{editorText("introTitle", lang)}</h1>
          <p className="mt-2 max-w-3xl text-sm text-muted-foreground">{editorText("introText", lang)}</p>
          <ol className="my-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs font-medium sm:text-sm">
            {(["stepChoose", "stepPersonalize", "stepDeliver"] as const).map((step, index) => (
              <li key={step} className="flex min-w-0 items-center gap-2">
                {index > 0 && <ArrowRight className="h-3.5 w-3.5 shrink-0 text-gold" aria-hidden />}
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-gold/50 bg-gold/10 text-foreground">{index + 1}</span>
                <span>{editorText(step, lang)}</span>
              </li>
            ))}
          </ol>
          <PublicCategoryButtons selected={CREATE_YOUR_OWN} />
        </div>
      </section>
      <section className="mx-auto max-w-7xl px-5 py-6 lg:px-8">
        <TemplateGrid group={group ?? ""} onGroup={(slug) => void navigate({ to: ".", search: slug ? { group: slug } : {}, replace: true })} />
      </section>
    </SiteLayout>
  );
}
