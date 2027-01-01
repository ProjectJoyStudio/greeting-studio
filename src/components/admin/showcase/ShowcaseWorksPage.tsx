import { useEffect, useState } from "react";
import { getRouteApi } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useI18n } from "@/lib/i18n";
import { LANGS } from "@/lib/i18n/types";
import { useAdminRole } from "@/lib/admin/role";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { WorkPreview } from "@/components/showcase/WorkPreview";
import { listAdminShowcase, saveShowcaseWork, setShowcasePublication, deleteShowcaseWork } from "@/lib/showcase/showcase.functions";
import { uploadSiteMediaFile } from "@/lib/site-media/site-media-upload";
import { SHOWCASE_CATEGORIES, CATEGORY_LABELS, acceptsWorkMedia, workTitle, type WorkCategory, type ShowcaseWork } from "@/lib/showcase/model";
import { sw } from "@/lib/showcase/i18n";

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
    {query.isPending ? <p>{sw(lang, "load")}</p> : !query.data?.works.length ? <p>{sw(lang, "empty")}</p> : <div className="grid gap-5 xl:grid-cols-2">{query.data.works.map((work) => <WorkEditor key={work.id} work={work} refresh={refresh} />)}</div>}
    <div className="flex items-center gap-3"><Button variant="outline" disabled={page <= 1 || query.isFetching} onClick={() => void navigate({ search: { category, page: page - 1 } })}>{sw(lang, "previous")}</Button><span>{page}</span><Button variant="outline" disabled={page * 20 >= (query.data?.count ?? 0) || query.isFetching} onClick={() => void navigate({ search: { category, page: page + 1 } })}>{sw(lang, "next")}</Button></div>
  </div>;
}

function WorkEditor({ work, refresh }: { work: ShowcaseWork; refresh: () => Promise<void> }) {
  const { lang, t } = useI18n();
  const [titles, setTitles] = useState({ ...emptyTitles(), ...work.title_translations });
  const [order, setOrder] = useState(work.sort_order);
  const [source, setSource] = useState<"official" | "customer">(work.source_kind ?? "official");
  const [permission, setPermission] = useState(work.permission_note ?? "");
  const [preview, setPreview] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [localError, setLocalError] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    setTitles({ ...emptyTitles(), ...work.title_translations }); setOrder(work.sort_order);
    setSource(work.source_kind ?? "official"); setPermission(work.permission_note ?? "");
  }, [work]);
  const save = useServerFn(saveShowcaseWork);
  const publication = useServerFn(setShowcasePublication);
  const remove = useServerFn(deleteShowcaseWork);
  const saveMutation = useMutation({ mutationFn: () => save({ data: { id: work.id, category: work.category, titles, sortOrder: order, sourceKind: source, permissionNote: permission } }), onSuccess: async () => { setSaved(true); await refresh(); } });
  const publicationMutation = useMutation({ mutationFn: () => publication({ data: { id: work.id, published: !work.published } }), onSuccess: refresh });
  const deleteMutation = useMutation({ mutationFn: () => remove({ data: { id: work.id, confirmation: "DELETE" } }), onSuccess: refresh });
  const upload = useMutation({ mutationFn: (file: File) => uploadSiteMediaFile({ category: "showcase", targetId: work.id, file }), onSuccess: refresh });
  const busy = saveMutation.isPending || publicationMutation.isPending || deleteMutation.isPending || upload.isPending;
  const dirty = JSON.stringify(titles) !== JSON.stringify({ ...emptyTitles(), ...work.title_translations }) || order !== work.sort_order || source !== work.source_kind || permission !== (work.permission_note ?? "");
  const title = workTitle(work, lang, t(CATEGORY_LABELS[work.category]));
  return <article className="min-w-0 space-y-4 rounded-2xl border border-border bg-card p-5">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="min-w-0 break-words font-medium">{title}</h2><span className="text-xs text-muted-foreground">{sw(lang, work.published ? "published" : "draft")}</span></div>
    <div className="grid aspect-video place-items-center overflow-hidden rounded-xl bg-secondary/40">{work.imageUrl ? <img src={work.imageUrl} alt={title} loading="lazy" width={640} height={360} className="h-full w-full object-contain" /> : <span className="text-sm">{work.file_name ?? sw(lang, "noMedia")}</span>}</div>
    <div className="grid gap-3 sm:grid-cols-2">{LANGS.map(({ code: language }) => <label key={language} className="text-xs">{sw(lang, "name")} · {language.toUpperCase()}<Input value={titles[language]} maxLength={200} disabled={busy} onChange={(event) => { setSaved(false); setTitles((prev) => ({ ...prev, [language]: event.target.value })); }} /></label>)}</div>
    <label className="block text-sm">{sw(lang, "order")}<Input type="number" min={-1000000} max={1000000} step={1} value={order} disabled={busy} onChange={(event) => setOrder(Number(event.target.value))} /></label>
    <Select value={source} disabled={busy} onValueChange={(value) => setSource(value as "official" | "customer")}><SelectTrigger aria-label={sw(lang, "source")}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="official">{sw(lang, "official")}</SelectItem><SelectItem value="customer">{sw(lang, "customer")}</SelectItem></SelectContent></Select>
    {source === "customer" && <label className="block text-sm">{sw(lang, "permission")}<Textarea value={permission} maxLength={4000} disabled={busy} onChange={(event) => setPermission(event.target.value)} />{work.permission_recorded_at && <span className="text-xs text-muted-foreground">{sw(lang, "permissionDate")}: {new Date(work.permission_recorded_at).toLocaleString(lang)}</span>}</label>}
    <label className="block text-sm">{sw(lang, "upload")}<Input type="file" disabled={busy || dirty} accept={work.category === "cards" ? "image/jpeg,image/png,image/webp,image/gif,image/avif" : work.category === "video" ? "video/mp4,video/webm" : work.category === "animated" ? "image/gif,image/webp,video/mp4,video/webm" : "image/jpeg,image/png,image/webp,image/gif,image/avif,video/mp4,video/webm"} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; setLocalError(false); if (!file) return; if (!acceptsWorkMedia(work.category as WorkCategory, file.type)) { setLocalError(true); return; } upload.mutate(file); }} /></label>
    <div className="flex flex-wrap gap-2">
      <Button disabled={busy || !Number.isInteger(order)} onClick={() => saveMutation.mutate()}>{sw(lang, "save")}</Button>
      <Button variant="outline" disabled={busy || !work.content_type} onClick={() => setPreview(true)}>{sw(lang, "preview")}</Button>
      <Button variant="outline" disabled={busy || dirty || (!work.published && (!work.content_type || (source === "customer" && !permission.trim())))} onClick={() => publicationMutation.mutate()}>{sw(lang, work.published ? "hide" : "publish")}</Button>
      <Button variant="outline" disabled={busy} onClick={() => { setConfirmation(""); setDeleting(true); }}>{sw(lang, "remove")}</Button>
    </div>
    {saved && !dirty && <p className="text-sm" role="status">{sw(lang, "saved")}</p>}
    {publicationMutation.isError && <p className="text-sm text-destructive" role="alert">{sw(lang, "permissionError")}</p>}
    {(localError || saveMutation.isError || upload.isError || deleteMutation.isError) && <p className="text-sm text-destructive" role="alert">{sw(lang, "error")}</p>}
    {preview && <WorkPreview id={work.id} title={title} admin onClose={() => setPreview(false)} />}
    {deleting && <Dialog open onOpenChange={setDeleting}><DialogContent><DialogTitle>{sw(lang, "remove")}</DialogTitle><DialogDescription>{sw(lang, "deleteNote")}</DialogDescription><Input aria-label={sw(lang, "deleteConfirm")} value={confirmation} onChange={(event) => setConfirmation(event.target.value)} /><div className="flex gap-3"><Button variant="outline" onClick={() => setDeleting(false)}>{sw(lang, "cancel")}</Button><Button disabled={busy || confirmation !== "DELETE"} onClick={() => deleteMutation.mutate()}>{sw(lang, "remove")}</Button></div></DialogContent></Dialog>}
  </article>;
}