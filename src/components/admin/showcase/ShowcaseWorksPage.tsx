import { useRef, useState } from "react";
import { getRouteApi } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useI18n } from "@/lib/i18n";
import { LANGS, type Lang } from "@/lib/i18n/types";
import { useAdminRole } from "@/lib/admin/role";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { WorkPreview } from "@/components/showcase/WorkPreview";
import { listAdminShowcase, saveShowcaseWork, setShowcasePublication, deleteShowcaseWork, removeShowcaseWorkCover, translateShowcaseTitle } from "@/lib/showcase/showcase.functions";
import { uploadSiteMediaFile } from "@/lib/site-media/site-media-upload";
import { SHOWCASE_CATEGORIES, CATEGORY_LABELS, acceptsCoverMedia, acceptsWorkMedia, workTitle, type WorkCategory, type ShowcaseWork } from "@/lib/showcase/model";
import { sw, swe } from "@/lib/showcase/i18n";

const emptyTitles = () => ({ en: "", ru: "", uk: "", pl: "", de: "", fr: "" });
const route = getRouteApi("/admin/showcase-works");

export function ShowcaseWorksPage() {
  const { t, lang } = useI18n();
  const { role, loading } = useAdminRole();
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const category = SHOWCASE_CATEGORIES.find((value) => value === search.category) ?? "cards";
  const page = Math.min(100000, search.page ?? 1);
  const list = useServerFn(listAdminShowcase);
  const save = useServerFn(saveShowcaseWork);
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ["admin-showcase", category, page], queryFn: () => list({ data: { category, page } }), enabled: role === "super_admin", gcTime: 0 });
  const refresh = async () => { await qc.invalidateQueries({ queryKey: ["admin-showcase"] }); await qc.invalidateQueries({ queryKey: ["public-showcase"] }); await qc.invalidateQueries({ queryKey: ["showcase-preview"] }); };
  const add = useMutation({ mutationFn: () => save({ data: { category, titles: emptyTitles(), sortOrder: (query.data?.count ?? 0) + 1, sourceKind: "official", permissionNote: "" } }), onSuccess: refresh });
  if (loading) return <p>{sw(lang, "load")}</p>;
  if (role !== "super_admin") return <p role="alert">{sw(lang, "denied")}</p>;
  return <div className="space-y-6">
    <header><h1 className="font-display text-3xl font-semibold">{sw(lang, "title")}</h1><p className="mt-2 max-w-3xl text-sm text-muted-foreground">{sw(lang, "sub")}</p></header>
    <div className="flex flex-wrap items-end gap-4">
      <div className="w-full sm:w-72"><label className="mb-1 block text-sm">{sw(lang, "category")}</label><Select value={category} onValueChange={(value) => void navigate({ search: { category: value, page: 1 } })}><SelectTrigger aria-label={sw(lang, "category")}><SelectValue /></SelectTrigger><SelectContent>{SHOWCASE_CATEGORIES.map((value) => <SelectItem key={value} value={value}>{t(CATEGORY_LABELS[value])}</SelectItem>)}</SelectContent></Select></div>
      <Button disabled={add.isPending} onClick={() => add.mutate()}>{sw(lang, "add")}</Button><span>{sw(lang, "count")}: {query.data?.count ?? "—"}</span>
    </div>
    <p className="text-sm text-muted-foreground">{sw(lang, "mediaNote")}</p>
    {(query.isError || add.isError) && <p role="alert" className="text-destructive">{sw(lang, "error")}</p>}
    {query.isPending ? <p>{sw(lang, "load")}</p> : !query.data?.works.length ? <p>{sw(lang, "empty")}</p> : <div className="space-y-3">{query.data.works.map((work) => <WorkEditor key={work.id} work={work} refresh={refresh} />)}</div>}
    <div className="flex items-center gap-3"><Button variant="outline" disabled={page <= 1 || query.isFetching} onClick={() => void navigate({ search: { category, page: page - 1 } })}>{sw(lang, "previous")}</Button><span>{page}</span><Button variant="outline" disabled={page * 20 >= (query.data?.count ?? 0) || query.isFetching} onClick={() => void navigate({ search: { category, page: page + 1 } })}>{sw(lang, "next")}</Button></div>
  </div>;
}

function WorkEditor({ work, refresh }: { work: ShowcaseWork; refresh: () => Promise<void> }) {
  const { lang, t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [selectedSourceLanguage, setSourceLanguage] = useState<Lang | null>(null);
  const sourceLanguage = selectedSourceLanguage ?? lang;
  const [translationStatus, setTranslationStatus] = useState<Partial<Record<Lang, "ready" | "failed">>>({});
  const [translationsOpen, setTranslationsOpen] = useState(false);
  const translationLock = useRef(false);
  const [titles, setTitles] = useState({ ...emptyTitles(), ...work.title_translations });
  const [order, setOrder] = useState(work.sort_order);
  const [source, setSource] = useState<"official" | "customer">(work.source_kind ?? "official");
  const [permission, setPermission] = useState(work.permission_note ?? "");
  const [preview, setPreview] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [localError, setLocalError] = useState(false);
  const [saved, setSaved] = useState(false);
  const save = useServerFn(saveShowcaseWork);
  const publication = useServerFn(setShowcasePublication);
  const remove = useServerFn(deleteShowcaseWork);
  const saveMutation = useMutation({ mutationFn: () => save({ data: { id: work.id, category: work.category, titles, sortOrder: order, sourceKind: source, permissionNote: permission } }), onSuccess: async () => { setSaved(true); await refresh(); } });
  const publicationMutation = useMutation({ mutationFn: () => publication({ data: { id: work.id, published: !work.published } }), onSuccess: refresh });
  const deleteMutation = useMutation({ mutationFn: () => remove({ data: { id: work.id, confirmation: "DELETE" } }), onSuccess: refresh });
  const upload = useMutation({ mutationFn: (file: File) => uploadSiteMediaFile({ category: "showcase", targetId: work.id, file }), onSuccess: refresh });
  const coverUpload = useMutation({ mutationFn: (file: File) => uploadSiteMediaFile({ category: "showcase_cover", targetId: work.id, file }), onSuccess: refresh });
  const removeCover = useServerFn(removeShowcaseWorkCover);
  const coverRemoval = useMutation({ mutationFn: () => removeCover({ data: { id: work.id } }), onSuccess: refresh });
  const [coverPreview, setCoverPreview] = useState(false);
  const isVideo = !!work.content_type?.startsWith("video/");
  const translate = useServerFn(translateShowcaseTitle);
  const translationMutation = useMutation({
    mutationFn: (input: { source: Lang; text: string; targets: Lang[] }) => translate({ data: input }),
    retry: false,
    onSuccess: ({ results }) => {
      setSaved(false);
      setTitles((previous) => {
        const next = { ...previous };
        for (const result of results) {
          if (result.ok && !next[result.language].trim()) next[result.language] = result.text;
        }
        return next;
      });
      setTranslationStatus((previous) => {
        const next = { ...previous };
        for (const result of results) next[result.language] = result.ok ? "ready" : "failed";
        return next;
      });
      setTranslationsOpen(true);
    },
    onError: (_error, input) => {
      setTranslationStatus((previous) => ({ ...previous, ...Object.fromEntries(input.targets.map((language) => [language, "failed"])) }));
      setTranslationsOpen(true);
    },
    onSettled: () => { translationLock.current = false; },
  });
  const busy = translationMutation.isPending || saveMutation.isPending || publicationMutation.isPending || deleteMutation.isPending || upload.isPending || coverUpload.isPending || coverRemoval.isPending;
  const dirty = JSON.stringify(titles) !== JSON.stringify({ ...emptyTitles(), ...work.title_translations }) || order !== work.sort_order || source !== work.source_kind || permission !== (work.permission_note ?? "");
  const title = workTitle(work, lang, t(CATEGORY_LABELS[work.category]));
  const missingLanguages = LANGS.map(({ code }) => code).filter((language) => language !== sourceLanguage && !titles[language].trim() && translationStatus[language] !== "failed");
  const requestTranslation = (targets: Lang[]) => {
    if (translationLock.current || busy || !titles[sourceLanguage].trim()) return;
    const emptyTargets = targets.filter((language) => language !== sourceLanguage && !titles[language].trim());
    if (!emptyTargets.length) return;
    translationLock.current = true;
    translationMutation.mutate({ source: sourceLanguage, text: titles[sourceLanguage], targets: emptyTargets });
  };
  const changeTitle = (language: Lang, value: string) => {
    setSaved(false);
    setTitles((previous) => ({ ...previous, [language]: value }));
    setTranslationStatus((previous) => {
      const next = { ...previous };
      delete next[language];
      if (language === sourceLanguage) return {};
      return next;
    });
  };
  return <article className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-3">
    <div className="grid grid-cols-[4rem_minmax(0,1fr)] items-center gap-3 xl:grid-cols-[4rem_minmax(0,1fr)_auto]">
      <div className="grid h-12 w-16 place-items-center overflow-hidden rounded-md bg-secondary/40">{work.imageUrl ?? work.coverUrl ? <img src={work.imageUrl ?? work.coverUrl ?? ""} alt={title} loading="lazy" width={64} height={48} className="h-full w-full object-contain" /> : <span className="max-w-full truncate px-1 text-xs" title={work.file_name ?? sw(lang, "noMedia")}>{work.file_name ?? sw(lang, "noMedia")}</span>}</div>
      <div className="min-w-0"><h2 className="truncate text-sm font-medium" title={title}>{title}</h2><span className="text-xs text-muted-foreground">{sw(lang, work.published ? "published" : "draft")}</span></div>
      <div className="col-span-2 flex min-w-0 flex-wrap gap-2 xl:col-span-1">
        <Button size="sm" variant="outline" disabled={busy} aria-expanded={editing} onClick={() => setEditing((value) => !value)}>{editing ? sw(lang, "close") : swe(lang, "edit")}</Button>
        <Button size="sm" variant="outline" disabled={busy || !work.content_type} onClick={() => setPreview(true)}>{sw(lang, "preview")}</Button>
        <Button size="sm" variant="outline" disabled={busy || dirty || (!work.published && (!work.content_type || (source === "customer" && !permission.trim())))} onClick={() => publicationMutation.mutate()}>{sw(lang, work.published ? "hide" : "publish")}</Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => { setConfirmation(""); setDeleting(true); }}>{sw(lang, "remove")}</Button>
      </div>
    </div>
    {editing && <div className="space-y-3 border-t border-border pt-3">
      <div className="grid items-end gap-3 lg:grid-cols-[minmax(0,1fr)_14rem]">
        <label className="block text-sm">{sw(lang, "name")} · {sourceLanguage.toUpperCase()}<Input value={titles[sourceLanguage]} maxLength={200} disabled={busy} onChange={(event) => changeTitle(sourceLanguage, event.target.value)} /></label>
        <div><label className="mb-1 block text-sm">{swe(lang, "sourceLanguage")}</label><Select value={sourceLanguage} disabled={busy} onValueChange={(value) => { const language = LANGS.find(({ code }) => code === value)?.code; if (language) { setSourceLanguage(language); setTranslationStatus({}); } }}><SelectTrigger aria-label={swe(lang, "sourceLanguage")}><SelectValue /></SelectTrigger><SelectContent>{LANGS.map(({ code, label }) => <SelectItem key={code} value={code}>{label}</SelectItem>)}</SelectContent></Select></div>
      </div>
      <Button variant="outline" disabled={busy || !titles[sourceLanguage].trim() || !missingLanguages.length} onClick={() => requestTranslation(missingLanguages)}>{swe(lang, translationMutation.isPending ? "translating" : "translate")}</Button>
      <p className="text-xs text-muted-foreground">{swe(lang, "translationNote")}</p>
      <details open={translationsOpen} onToggle={(event) => setTranslationsOpen(event.currentTarget.open)} className="rounded-lg border border-border p-3">
        <summary className="cursor-pointer text-sm font-medium">{swe(lang, "translations")}</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">{LANGS.filter(({ code }) => code !== sourceLanguage).map(({ code: language, label }) => <div key={language}>
          <label className="block text-xs">{sw(lang, "name")} · {label}<Input value={titles[language]} maxLength={200} disabled={busy} onChange={(event) => changeTitle(language, event.target.value)} /></label>
          {translationStatus[language] === "ready" && <p className="mt-1 text-xs text-muted-foreground" role="status">{swe(lang, "translationReady")}</p>}
          {translationStatus[language] === "failed" && !titles[language].trim() && <div className="mt-1 space-y-1"><p className="text-xs text-destructive" role="alert">{swe(lang, "translationFailed")}</p><Button size="sm" variant="outline" disabled={busy || !titles[sourceLanguage].trim()} onClick={() => requestTranslation([language])}>{swe(lang, "retry")} · {language.toUpperCase()}</Button></div>}
        </div>)}</div>
      </details>
    <label className="block text-sm">{sw(lang, "order")}<Input type="number" min={-1000000} max={1000000} step={1} value={order} disabled={busy} onChange={(event) => setOrder(Number(event.target.value))} /></label>
    <Select value={source} disabled={busy} onValueChange={(value) => setSource(value as "official" | "customer")}><SelectTrigger aria-label={sw(lang, "source")}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="official">{sw(lang, "official")}</SelectItem><SelectItem value="customer">{sw(lang, "customer")}</SelectItem></SelectContent></Select>
    {source === "customer" && <label className="block text-sm">{sw(lang, "permission")}<Textarea value={permission} maxLength={4000} disabled={busy} onChange={(event) => setPermission(event.target.value)} />{work.permission_recorded_at && <span className="text-xs text-muted-foreground">{sw(lang, "permissionDate")}: {new Date(work.permission_recorded_at).toLocaleString(lang)}</span>}</label>}
    <label className="block text-sm">{sw(lang, "upload")}<Input type="file" disabled={busy || dirty} accept={work.category === "video" ? "video/mp4,video/webm" : work.category === "animated" ? "image/gif,image/webp,video/mp4,video/webm" : "image/jpeg,image/png,image/webp,image/gif,image/avif,video/mp4,video/webm"} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; setLocalError(false); if (!file) return; if (!acceptsWorkMedia(work.category as WorkCategory, file.type)) { setLocalError(true); return; } upload.mutate(file); }} /></label>
    {isVideo && <div className="space-y-2 rounded-lg border border-border p-3">
      <p className="text-sm font-medium">{swe(lang, "cover")}</p>
      <div className="grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-3">
        <div className="showcase-media-surface grid h-16 w-24 place-items-center overflow-hidden rounded-md">{work.coverUrl ? <img src={work.coverUrl} alt={swe(lang, "cover")} loading="lazy" width={96} height={64} className="h-full w-full object-contain" /> : <span className="px-1 text-center text-xs text-muted-foreground">{swe(lang, "coverNone")}</span>}</div>
        <div className="min-w-0 space-y-2">
          {work.cover_file_name && <p className="truncate text-xs text-muted-foreground" title={work.cover_file_name}>{work.cover_file_name}</p>}
          <label className="block text-sm">{swe(lang, "coverUpload")}<Input type="file" disabled={busy || dirty} accept="image/jpeg,image/png,image/webp,image/avif" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; setLocalError(false); if (!file) return; if (!acceptsCoverMedia(work.content_type, file.type) || file.size > 25 * 1024 * 1024) { setLocalError(true); return; } coverUpload.mutate(file); }} /></label>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={busy || !work.coverUrl} onClick={() => setCoverPreview(true)}>{swe(lang, "coverPreview")}</Button>
            <Button size="sm" variant="outline" disabled={busy || dirty || !work.coverUrl} onClick={() => coverRemoval.mutate()}>{swe(lang, "coverRemove")}</Button>
          </div>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{swe(lang, "coverNote")}</p>
    </div>}
      <Button disabled={busy || !Number.isInteger(order)} onClick={() => saveMutation.mutate()}>{sw(lang, "save")}</Button>
    </div>}
    {saved && !dirty && <p className="text-sm" role="status">{sw(lang, "saved")}</p>}
    {publicationMutation.isError && <p className="text-sm text-destructive" role="alert">{sw(lang, "permissionError")}</p>}
    {(localError || saveMutation.isError || upload.isError || coverUpload.isError || coverRemoval.isError || deleteMutation.isError) && <p className="text-sm text-destructive" role="alert">{sw(lang, "error")}</p>}
    {preview && <WorkPreview id={work.id} title={title} admin {...(work.coverUrl ? { poster: work.coverUrl } : {})} onClose={() => setPreview(false)} />}
    {coverPreview && work.coverUrl && <Dialog open onOpenChange={setCoverPreview}><DialogContent className="max-w-[min(92vw,860px)]"><DialogTitle className="break-words">{swe(lang, "cover")}</DialogTitle><DialogDescription className="sr-only">{swe(lang, "coverPreview")}</DialogDescription><div className="showcase-media-surface grid aspect-video max-h-[65vh] w-full place-items-center overflow-hidden rounded-xl"><img src={work.coverUrl} alt={title} className="h-full min-h-0 w-full object-contain" /></div></DialogContent></Dialog>}
    {deleting && <Dialog open onOpenChange={setDeleting}><DialogContent><DialogTitle>{sw(lang, "remove")}</DialogTitle><DialogDescription>{sw(lang, "deleteNote")}</DialogDescription><Input aria-label={sw(lang, "deleteConfirm")} value={confirmation} onChange={(event) => setConfirmation(event.target.value)} /><div className="flex gap-3"><Button variant="outline" onClick={() => setDeleting(false)}>{sw(lang, "cancel")}</Button><Button disabled={busy || confirmation !== "DELETE"} onClick={() => deleteMutation.mutate()}>{sw(lang, "remove")}</Button></div></DialogContent></Dialog>}
  </article>;
}