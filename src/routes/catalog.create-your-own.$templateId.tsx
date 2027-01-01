import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { CardEditor } from "@/components/card-editor/CardEditor";
import { useI18n } from "@/lib/i18n";
import { editorText } from "@/lib/card-editor/i18n";
import { getEditableTemplate } from "@/lib/catalog/editable-templates.functions";

export const Route = createFileRoute("/catalog/create-your-own/$templateId")({
  head: () => ({
    meta: [
      { title: "Personalize Your Card — Project Joy" },
      { name: "description", content: "Add your own photos and greeting to a Project Joy template. Everything stays on your device." },
      { property: "og:title", content: "Personalize Your Card — Project Joy" },
      { property: "og:description", content: "Add your own photos and greeting to a free Project Joy template." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: TemplateEditorPage,
});

function TemplateEditorPage() {
  const { templateId } = Route.useParams();
  const { lang } = useI18n();
  const read = useServerFn(getEditableTemplate);
  // Read once per visit: a refreshed address would restart the editor's picture.
  const template = useQuery({
    queryKey: ["editable-template", templateId],
    queryFn: () => read({ data: { id: templateId } }),
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  if (template.data) return <CardEditor key={template.data.sourceKey} template={template.data} />;
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-warm-gradient p-6 text-center text-sm text-muted-foreground" role={template.isPending ? "status" : "alert"}>
      <p>{editorText(template.isPending ? "loading" : template.isError ? "loadError" : "notFound", lang)}</p>
      {template.isError && <button type="button" onClick={() => void template.refetch()} className="rounded-full border border-border bg-card/70 px-4 py-1.5 text-xs font-medium text-foreground/80">{editorText("retry", lang)}</button>}
      {!template.isPending && <Link to="/catalog/create-your-own" className="rounded-full border border-gold/70 bg-gold/15 px-4 py-1.5 text-xs font-medium text-foreground">{editorText("back", lang)}</Link>}
    </div>
  );
}
