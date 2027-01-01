import { useEffect, useRef } from "react";
import { Link } from "@tanstack/react-router";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { useI18n } from "@/lib/i18n";
import { editorText } from "@/lib/card-editor/i18n";
import { getEditableTemplatesPage } from "@/lib/catalog/editable-templates.functions";
import { mergeTemplatePages, templateName } from "@/lib/catalog/editable-templates";
import { usePublicTaxonomy } from "@/lib/catalog/usePublicCards";
import { publicName } from "@/lib/catalog/public-groups";

/** Published editable templates, one server page at a time, loaded further while scrolling. */
export function TemplateGrid({ group, onGroup }: { group: string; onGroup: (slug: string) => void }) {
  const { lang } = useI18n();
  const fetchPage = useServerFn(getEditableTemplatesPage);
  const taxonomy = usePublicTaxonomy();
  const category = taxonomy.data?.groups.find((g) => g.slug === group)?.id ?? "";
  const waiting = Boolean(group) && taxonomy.isPending;
  const result = useInfiniteQuery({
    queryKey: ["public-editable-templates", category],
    enabled: !waiting,
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => fetchPage({ data: { offset: pageParam, category }, signal }),
    getNextPageParam: (last) => last.next,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
  const all = useInfiniteQuery({
    queryKey: ["public-editable-templates", ""],
    enabled: Boolean(category),
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => fetchPage({ data: { offset: pageParam, category: "" }, signal }),
    getNextPageParam: (last) => last.next,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
  const templates = mergeTemplatePages(result.data?.pages ?? []);
  const used = new Set((category ? all.data : result.data)?.pages[0]?.categories ?? []);
  const groups = (taxonomy.data?.groups ?? []).filter((g) => used.has(g.id));
  const { hasNextPage, isFetching, isFetchNextPageError, fetchNextPage } = result;
  const sentinel = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasNextPage || isFetching || isFetchNextPageError) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries[0]?.isIntersecting) void fetchNextPage({ cancelRefetch: false });
    }, { rootMargin: "600px 0px" });
    observer.observe(el);
    return () => observer.disconnect();
  }, [templates.length, hasNextPage, isFetching, isFetchNextPageError, fetchNextPage]);

  const chip = (on: boolean) => on ? "rounded-full border border-gold/70 bg-gold/20 px-3 py-1 text-xs font-medium text-foreground" : "rounded-full border border-border bg-card/70 px-3 py-1 text-xs font-medium text-foreground/80 transition hover:border-gold/60";
  const retry = (action: () => void) => (
    <div role="alert" className="flex flex-col items-center gap-4 py-12 text-center">
      <p className="text-sm text-muted-foreground">{editorText("loadError", lang)}</p>
      <button type="button" onClick={action} className={chip(false)}>{editorText("retry", lang)}</button>
    </div>
  );

  return (
    <div className="grid gap-6">
      {groups.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <button type="button" aria-pressed={!group} onClick={() => onGroup("")} className={chip(!group)}>{editorText("allTemplates", lang)}</button>
          {groups.map((g) => <button key={g.id} type="button" aria-pressed={group === g.slug} onClick={() => onGroup(g.slug)} className={chip(group === g.slug)}>{publicName(g, lang)}</button>)}
        </div>
      )}
      {waiting || result.isPending ? <p className="py-16 text-center text-sm text-muted-foreground">{editorText("loading", lang)}</p>
        : result.isError && templates.length === 0 ? retry(() => void result.refetch())
        : templates.length === 0 ? <p className="py-16 text-center text-sm text-muted-foreground">{editorText("empty", lang)}</p>
        : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {templates.map((item, index) => {
              const name = templateName(item.names, lang);
              return (
                <Link
                  key={item.id}
                  to="/catalog/create-your-own/$templateId"
                  params={{ templateId: item.id }}
                  aria-label={`${editorText("open", lang)}${name ? `: ${name}` : ""}`}
                  className="group relative block overflow-hidden rounded-xl border border-border/60 bg-muted transition hover:-translate-y-0.5 hover:border-gold/60 hover:shadow-warm"
                  style={{ aspectRatio: `${item.width} / ${item.height}` }}
                >
                  <img src={item.thumbUrl ?? item.imageUrl ?? ""} alt={name} width={item.width} height={item.height} loading={index < 5 ? "eager" : "lazy"} decoding="async" className="absolute inset-0 h-full w-full object-cover" />
                  <span className="absolute inset-x-0 bottom-0 bg-linear-to-t from-black/60 to-transparent px-2.5 pb-2 pt-6 text-left text-xs font-medium text-white">{name || editorText("open", lang)}</span>
                </Link>
              );
            })}
          </div>
        )}
      <div ref={sentinel} className="flex h-10 items-center justify-center" aria-live="polite">
        {result.isFetchingNextPage && <p className="text-sm text-muted-foreground">{editorText("loading", lang)}</p>}
        {isFetchNextPageError && !result.isFetchingNextPage && retry(() => void fetchNextPage({ cancelRefetch: false }))}
      </div>
    </div>
  );
}
