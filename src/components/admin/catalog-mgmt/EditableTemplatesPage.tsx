import { useEffect, useRef, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Eye, ImageOff, Languages, Pencil, Plus, Trash2, Upload } from "lucide-react";

import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useI18n } from "@/lib/i18n";
import { LANGS, type Lang } from "@/lib/i18n/types";
import { useCatalogAction } from "@/lib/admin/catalog-mgmt/useCatalogAction";
import { resizeCatalogThumbnail } from "@/lib/admin/catalog-mgmt/thumbnail";
import { uploadSiteMediaFile } from "@/lib/site-media/site-media-upload";
import { usePublicTaxonomy } from "@/lib/catalog/usePublicCards";
import { publicName } from "@/lib/catalog/public-groups";
import { deleteAdminTemplate, getAdminTemplateImage, listAdminTemplates, saveAdminTemplate, translateTemplateTitle } from "@/lib/catalog/editable-templates.functions";
import { TEMPLATE_LANGS, TEMPLATE_MAX_BYTES, TEMPLATE_PAGE_SIZE, TEMPLATE_STATUSES, TEMPLATE_TYPES, emptyNames, templateName, type AdminTemplate, type TemplateNames, type TemplateStatus } from "@/lib/catalog/editable-templates";
import { templateAdminText, type TemplateAdminKey } from "@/lib/catalog/template-admin-i18n";
import { Section } from "./shared";

const field = "w-full rounded-md border border-border/60 bg-background px-3 py-2 text-sm outline-hidden focus:border-primary/60";
const button = "inline-flex items-center gap-1.5 rounded-md border border-border/60 bg-background px-3 py-1.5 text-xs transition hover:bg-muted/50 disabled:opacity-40";
const primary = "inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition hover:opacity-90 disabled:opacity-40";
const LIST_KEY = "catalog-templates-admin";

function useSettled(value: string, ms = 300) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return settled;
}

export function EditableTemplatesPage() {
  const { lang } = useI18n();
  const T = (key: TemplateAdminKey) => templateAdminText(key, lang);
  const client = useQueryClient();
  const list = useServerFn(listAdminTemplates);
  const save = useServerFn(saveAdminTemplate);
  const remove = useServerFn(deleteAdminTemplate);
  const { run, pending } = useCatalogAction();
  const [page, setPage] = useState(1);
  const [text, setText] = useState("");
  const [status, setStatus] = useState<"" | TemplateStatus>("");
  const [editing, setEditing] = useState<AdminTemplate | "new" | null>(null);
  const [deleting, setDeleting] = useState<AdminTemplate | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const search = useSettled(text.trim());
  const taxonomy = usePublicTaxonomy();
  const query = useQuery({
    queryKey: [LIST_KEY, page, search, status],
    queryFn: () => list({ data: { page, search, status } }),
    placeholderData: keepPreviousData,
  });
  const rows = query.data?.rows ?? [];
  const total = query.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / TEMPLATE_PAGE_SIZE));
  const shown = query.data?.page ?? page;
  const refresh = () => client.invalidateQueries({ queryKey: [LIST_KEY] });
  const categoryName = (id: string | null) => {
    const group = taxonomy.data?.groups.find((g) => g.id === id);
    return group ? publicName(group, lang) : "—";
  };

  const setRowStatus = (row: AdminTemplate, next: TemplateStatus) => run(async () => {
    const result = await save({ data: { id: row.id, names: row.names, sourceLanguage: row.sourceLanguage, categoryId: row.categoryId, displayOrder: row.displayOrder, status: next, allowDownloading: row.allowDownloading, allowSharing: row.allowSharing } });
    if (!result.ok) {
      if (result.error === "template_image_required") { toast.error(T("imageRequired")); return; }
      throw new Error(result.error);
    }
    toast.success(T("saved"));
    await refresh();
  });
  const confirmDelete = () => {
    const row = deleting;
    if (!row) return;
    void run(async () => {
      await remove({ data: { id: row.id } });
      setDeleting(null);
      if (editing !== "new" && editing?.id === row.id) setEditing(null);
      toast.success(T("deleted"));
      await refresh();
    });
  };

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-[Fraunces] text-lg font-semibold">{T("title")}</h2>
          <p className="max-w-2xl text-sm text-muted-foreground">{T("intro")}</p>
        </div>
        <button type="button" onClick={() => setEditing("new")} className={primary}><Plus className="h-3.5 w-3.5" />{T("add")}</button>
      </div>

      {editing && (
        <TemplateForm
          key={editing === "new" ? "new" : editing.id}
          template={editing === "new" ? null : editing}
          onPreview={setPreviewId}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); void refresh(); }}
        />
      )}

      <div className="flex flex-wrap gap-2">
        <input type="search" value={text} onChange={(event) => { setText(event.target.value); setPage(1); }} placeholder={T("search")} aria-label={T("search")} className={`${field} max-w-xs`} />
        <select value={status} onChange={(event) => { setStatus(event.target.value as "" | TemplateStatus); setPage(1); }} aria-label={T("allStatuses")} className={`${field} w-auto`}>
          <option value="">{T("allStatuses")}</option>
          {TEMPLATE_STATUSES.map((value) => <option key={value} value={value}>{T(value)}</option>)}
        </select>
      </div>

      {query.isPending ? <p className="py-8 text-center text-sm text-muted-foreground">{T("loading")}</p>
        : query.isError ? <p role="alert" className="py-8 text-center text-sm text-destructive">{T("loadError")}</p>
        : rows.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">{T("empty")}</p>
        : (
          <ul className="grid gap-2">
            {rows.map((row) => (
              <li key={row.id} className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 rounded-lg border border-border/60 bg-card/70 p-2.5 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
                <div className="grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-md bg-muted">
                  {row.thumbUrl ? <img src={row.thumbUrl} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" /> : <ImageOff className="h-5 w-5 text-muted-foreground" aria-label={T("noPicture")} />}
                </div>
                <div className="min-w-0 text-sm">
                  <p className="truncate font-medium">{templateName(row.names, lang) || "—"}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {T(row.status)} · {categoryName(row.categoryId)} · {T("order")}: {row.displayOrder}{row.width && row.height ? ` · ${row.width}×${row.height}` : ""}
                  </p>
                </div>
                <div className="col-span-2 flex flex-wrap gap-1.5 sm:col-span-1 sm:justify-end">
                  {row.hasImage && <button type="button" onClick={() => setPreviewId(row.id)} className={button}><Eye className="h-3.5 w-3.5" />{T("preview")}</button>}
                  <button type="button" onClick={() => setEditing(row)} className={button}><Pencil className="h-3.5 w-3.5" />{T("edit")}</button>
                  {row.status === "published"
                    ? <button type="button" disabled={pending} onClick={() => void setRowStatus(row, "hidden")} className={button}>{T("hide")}</button>
                    : <button type="button" disabled={pending} onClick={() => void setRowStatus(row, "published")} className={button}>{T("publish")}</button>}
                  <button type="button" disabled={pending} onClick={() => setDeleting(row)} className={`${button} text-destructive`}><Trash2 className="h-3.5 w-3.5" />{T("delete")}</button>
                </div>
              </li>
            ))}
          </ul>
        )}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/60 bg-card/70 p-3 text-sm">
        <span aria-live="polite">{query.isFetching ? T("loading") : `${T("total")}: ${total} · ${T("page")} ${shown} / ${pages}`}</span>
        <div className="flex gap-2">
          <button type="button" disabled={query.isFetching || shown <= 1} onClick={() => setPage(shown - 1)} className="rounded border border-border bg-background px-3 py-1 disabled:opacity-40">{T("previous")}</button>
          <button type="button" disabled={query.isFetching || shown >= pages} onClick={() => setPage(shown + 1)} className="rounded border border-border bg-background px-3 py-1 disabled:opacity-40">{T("next")}</button>
        </div>
      </div>

      <AlertDialog open={deleting !== null} onOpenChange={(open) => { if (!open) setDeleting(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{T("deleteTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{T("deleteText")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{T("cancel")}</AlertDialogCancel>
            <AlertDialogAction disabled={pending} onClick={(event) => { event.preventDefault(); confirmDelete(); }}>{T("delete")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {previewId && <TemplatePreview id={previewId} onClose={() => setPreviewId(null)} />}
    </div>
  );
}

/** The full picture is requested only when staff open this preview. */
function TemplatePreview({ id, onClose }: { id: string; onClose: () => void }) {
  const { lang } = useI18n();
  const read = useServerFn(getAdminTemplateImage);
  const image = useQuery({ queryKey: ["catalog-template-admin-image", id], queryFn: () => read({ data: { id } }), gcTime: 0 });
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{templateAdminText("preview", lang)}</DialogTitle>
          <DialogDescription className="sr-only">{templateAdminText("picture", lang)}</DialogDescription>
        </DialogHeader>
        {image.data?.url ? <img src={image.data.url} alt="" className="mx-auto max-h-[70vh] w-auto rounded-lg" />
          : <p className="py-10 text-center text-sm text-muted-foreground">{templateAdminText(image.isPending ? "loading" : image.isError ? "loadError" : "noPicture", lang)}</p>}
      </DialogContent>
    </Dialog>
  );
}

function TemplateForm({ template, onClose, onSaved, onPreview }: { template: AdminTemplate | null; onClose: () => void; onSaved: () => void; onPreview: (id: string) => void }) {
  const { lang } = useI18n();
  const T = (key: TemplateAdminKey) => templateAdminText(key, lang);
  const save = useServerFn(saveAdminTemplate);
  const translate = useServerFn(translateTemplateTitle);
  const taxonomy = usePublicTaxonomy();
  const { run, pending } = useCatalogAction();
  const [names, setNames] = useState<TemplateNames>(() => template?.names ?? emptyNames());
  const [source, setSource] = useState<Lang>(template?.sourceLanguage ?? lang);
  const [categoryId, setCategoryId] = useState(template?.categoryId ?? "");
  const [order, setOrder] = useState(String(template?.displayOrder ?? 0));
  const [allowDownloading, setAllowDownloading] = useState(template?.allowDownloading ?? true);
  const [allowSharing, setAllowSharing] = useState(template?.allowSharing ?? true);
  const [file, setFile] = useState<{ file: File; width: number; height: number; url: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [translating, setTranslating] = useState(false);
  // Kept across retries so a repeated save never creates a second template or uploads twice.
  const id = useRef<string | null>(template?.id ?? null);
  const hasImage = useRef(Boolean(template?.hasImage));
  const input = useRef<HTMLInputElement>(null);
  const fileUrl = file?.url;
  useEffect(() => () => { if (fileUrl) URL.revokeObjectURL(fileUrl); }, [fileUrl]);

  async function choose(next: File | undefined) {
    if (!next) return;
    setProblem(null);
    if (!TEMPLATE_TYPES.includes(next.type) || next.size > TEMPLATE_MAX_BYTES) { setProblem(T("badFile")); return; }
    try {
      const bitmap = await createImageBitmap(next);
      const size = { width: bitmap.width, height: bitmap.height };
      bitmap.close();
      setFile({ file: next, ...size, url: URL.createObjectURL(next) });
    } catch {
      setProblem(T("badFile"));
    }
  }
  async function translateTitles() {
    const text = names[source].trim();
    if (!text || translating) return;
    const others = TEMPLATE_LANGS.filter((code) => code !== source);
    const empty = others.filter((code) => !names[code].trim());
    setTranslating(true);
    try {
      const { results } = await translate({ data: { source, text, targets: empty.length ? empty : others } });
      setNames((prev) => {
        const next = { ...prev };
        for (const result of results) if (result.ok) next[result.language] = result.text;
        return next;
      });
      if (results.some((result) => !result.ok)) toast.warning(T("translateFailed"));
    } catch {
      toast.error(T("translateFailed"));
    } finally {
      setTranslating(false);
    }
  }
  const submit = (target: TemplateStatus) => run(async () => {
    setProblem(null);
    if (!TEMPLATE_LANGS.some((code) => names[code].trim())) { setProblem(T("nameRequired")); return; }
    if (target === "published" && !hasImage.current && !file) { setProblem(T("imageRequired")); return; }
    const payload = { names, sourceLanguage: source, categoryId: categoryId || null, displayOrder: Math.trunc(Number(order)) || 0, allowDownloading, allowSharing };
    // The picture is attached before the template may be published.
    const interim: TemplateStatus = file ? (hasImage.current && template ? template.status : "draft") : target;
    const first = await save({ data: { ...(id.current ? { id: id.current } : {}), ...payload, status: id.current ? interim : "draft" } });
    if (!first.ok) throw new Error(first.error);
    let stored: TemplateStatus = id.current ? interim : "draft";
    id.current = first.id;
    if (file) {
      await uploadSiteMediaFile({ category: "template", targetId: first.id, file: file.file, width: file.width, height: file.height });
      hasImage.current = true;
      const original = file.file;
      setFile(null);
      try {
        const thumbnail = await resizeCatalogThumbnail(original);
        await uploadSiteMediaFile({ category: "template_thumb", targetId: first.id, file: thumbnail.file, width: thumbnail.width, height: thumbnail.height });
      } catch {
        toast.warning(T("thumbFailed"));
      }
    }
    if (stored !== target) {
      const second = await save({ data: { id: first.id, ...payload, status: target } });
      if (!second.ok) throw new Error(second.error);
      stored = target;
    }
    toast.success(T("saved"));
    onSaved();
  });

  const currentStatus = template?.status ?? "draft";
  return (
    <Section title={template ? T("edit") : T("add")}>
      <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
        <div className="grid content-start gap-2 text-xs">
          <span className="text-muted-foreground">{T("picture")}</span>
          <div className="grid aspect-[4/5] place-items-center overflow-hidden rounded-lg border border-dashed border-border/60 bg-muted/30">
            {file ? <img src={file.url} alt="" className="h-full w-full object-contain" />
              : template?.thumbUrl ? <img src={template.thumbUrl} alt="" className="h-full w-full object-contain" />
              : <ImageOff className="h-6 w-6 text-muted-foreground" aria-label={T("noPicture")} />}
          </div>
          {file && <p className="text-muted-foreground">{file.width}×{file.height}px</p>}
          <div className="flex flex-wrap gap-1.5">
            <button type="button" disabled={pending} onClick={() => input.current?.click()} className={button}><Upload className="h-3.5 w-3.5" />{hasImage.current || file ? T("replace") : T("upload")}</button>
            {template?.hasImage && !file && <button type="button" onClick={() => onPreview(template.id)} className={button}><Eye className="h-3.5 w-3.5" />{T("preview")}</button>}
          </div>
          <input ref={input} type="file" accept={TEMPLATE_TYPES.join(",")} hidden onChange={(event) => { const next = event.target.files?.[0]; event.target.value = ""; void choose(next); }} />
          <p className="text-muted-foreground">{T("pictureHint")}</p>
        </div>

        <div className="grid content-start gap-3">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_160px]">
            <label className="grid gap-1 text-xs"><span className="text-muted-foreground">{T("name")} *</span>
              <input value={names[source]} maxLength={200} onChange={(event) => setNames({ ...names, [source]: event.target.value })} className={field} />
            </label>
            <label className="grid gap-1 text-xs"><span className="text-muted-foreground">{T("sourceLanguage")}</span>
              <select value={source} onChange={(event) => setSource(event.target.value as Lang)} className={field}>
                {LANGS.map((item) => <option key={item.code} value={item.code}>{item.label}</option>)}
              </select>
            </label>
          </div>
          <button type="button" disabled={translating || pending || !names[source].trim()} onClick={() => void translateTitles()} className={`${button} justify-self-start`}>
            <Languages className="h-3.5 w-3.5" />{translating ? T("translating") : T("translate")}
          </button>
          <fieldset className="grid gap-2 sm:grid-cols-2">
            <legend className="mb-1 text-xs text-muted-foreground">{T("translations")}</legend>
            {LANGS.filter((item) => item.code !== source).map((item) => (
              <label key={item.code} className="grid grid-cols-[2rem_minmax(0,1fr)] items-center gap-2 text-xs">
                <span className="text-muted-foreground">{item.flag}</span>
                <input value={names[item.code]} maxLength={200} aria-label={`${T("name")} — ${item.label}`} onChange={(event) => setNames({ ...names, [item.code]: event.target.value })} className={field} />
              </label>
            ))}
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-xs"><span className="text-muted-foreground">{T("category")}</span>
              <select value={categoryId} onChange={(event) => setCategoryId(event.target.value)} className={field}>
                <option value="">{T("noCategory")}</option>
                {(taxonomy.data?.groups ?? []).map((group) => <option key={group.id} value={group.id}>{publicName(group, lang)}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-xs"><span className="text-muted-foreground">{T("order")}</span>
              <input type="number" value={order} onChange={(event) => setOrder(event.target.value)} className={field} />
            </label>
          </div>
          <div className="flex flex-wrap gap-4 text-xs">
            <label className="flex items-center gap-2"><input type="checkbox" checked={allowDownloading} onChange={(event) => setAllowDownloading(event.target.checked)} />{T("allowDownload")}</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={allowSharing} onChange={(event) => setAllowSharing(event.target.checked)} />{T("allowShare")}</label>
          </div>
          {problem && <p role="alert" className="text-xs text-destructive">{problem}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={pending} onClick={() => void submit(currentStatus)} className={primary}>{pending ? T("saving") : T("save")}</button>
            {currentStatus !== "published" && <button type="button" disabled={pending} onClick={() => void submit("published")} className={button}>{T("publish")}</button>}
            {currentStatus === "published" && <button type="button" disabled={pending} onClick={() => void submit("hidden")} className={button}>{T("hide")}</button>}
            <button type="button" disabled={pending} onClick={onClose} className={button}>{T("cancel")}</button>
          </div>
        </div>
      </div>
    </Section>
  );
}
