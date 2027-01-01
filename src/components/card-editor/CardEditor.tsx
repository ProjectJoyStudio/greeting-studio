// The free "Create Your Own Card" editor. Photos, texts, the preview and the finished
// PNG exist only in this browser tab: nothing the visitor adds is uploaded or stored.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useBlocker } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ArrowLeft, Download, ImagePlus, Loader2, Redo2, Send, SlidersHorizontal, Type, Undo2 } from "lucide-react";

import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { notifyDeliveryProblem } from "@/components/content-marking/marking-hold";
import { useI18n } from "@/lib/i18n";
import { holdCode } from "@/lib/content-marking/hold";
import { canShareFiles, shareMediaFile } from "@/lib/share/share-media";
import { saveBlobAs } from "@/lib/greeting-card/card-export";
import { CARD_FONTS } from "@/lib/greeting-card/types";
import { catalogDeliveryText } from "@/lib/catalog/delivery-i18n";
import { authorizeTemplateDelivery } from "@/lib/catalog/editable-templates.functions";
import { templateName, type EditorTemplate } from "@/lib/catalog/editable-templates";
import { REF, addLayer, commit, emptyHistory, newPhoto, newText, patchLayer, photoCount, redo, removeLayer, shiftLayer, undo, type History, type Layer, type PhotoLayer, type TextLayer } from "@/lib/card-editor/model";
import { composeCardPng, loadImage } from "@/lib/card-editor/render";
import { prepareEditorPhoto, requirePhotoMemory } from "@/lib/card-editor/photo";
import { editorText, type EditorTextKey } from "@/lib/card-editor/i18n";
import { EditorStage } from "./EditorStage";
import { LayerPanel } from "./LayerPanel";

type Action = "download" | "share";
const FILE_NAME = "project-joy-card.png";

export function CardEditor({ template }: { template: EditorTemplate }) {
  const { t, lang } = useI18n();
  const L = useCallback((key: EditorTextKey) => editorText(key, lang), [lang]);
  const authorize = useServerFn(authorizeTemplateDelivery);

  const [history, setHistory] = useState<History>(emptyHistory);
  const [saved, setSaved] = useState<readonly Layer[]>(() => history.present);
  const [selected, setSelected] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<Action | null>(null);
  const [access, setAccess] = useState({ download: template.download, share: template.share });
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [imageError, setImageError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [assets, setAssets] = useState<ReadonlyMap<string, HTMLImageElement>>(() => new Map());
  const urls = useRef<string[]>([]);
  const active = useRef(true);
  const picker = useRef<HTMLInputElement>(null);
  const replacing = useRef<string | null>(null);
  const photoLoading = useRef(false);
  const [addingPhoto, setAddingPhoto] = useState(false);
  const ready = useRef<{ file: File; layers: readonly Layer[]; at: number } | null>(null);

  const layers = history.present;
  const assetsRef = useRef(assets);
  assetsRef.current = assets;
  const dirty = layers !== saved;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const refHeight = (REF * template.height) / template.width;
  const current = layers.find((l) => l.id === selected) ?? null;

  useEffect(() => {
    let cancelled = false;
    setImageError(false);
    loadImage(template.imageUrl, true).then((loaded) => { if (!cancelled) setImage(loaded); }, () => { if (!cancelled) setImageError(true); });
    return () => { cancelled = true; };
  }, [template.imageUrl, attempt]);

  // Temporary browser resources are released when the editor closes.
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      for (const url of urls.current) URL.revokeObjectURL(url);
      urls.current = [];
      ready.current = null;
      replacing.current = null;
      for (const photo of assetsRef.current.values()) photo.src = "";
    };
  }, []);

  // Keep images needed by undo/redo, but release discarded replacements and history.
  useEffect(() => {
    const retained = new Set<string>();
    for (const all of [...history.past, history.present, ...history.future]) {
      for (const layer of all) if (layer.kind === "photo") retained.add(layer.asset);
    }
    const next = new Map(assets);
    for (const [key, photo] of assets) {
      if (!retained.has(key)) { photo.src = ""; next.delete(key); }
    }
    if (next.size !== assets.size) setAssets(next);
    if (ready.current?.layers !== history.present) ready.current = null;
  }, [history, assets]);

  const apply = useCallback((change: (layers: readonly Layer[]) => readonly Layer[], tag: string | null) => {
    setHistory((h) => commit(h, change(h.present), tag, Date.now()));
  }, []);
  const change = useCallback((id: string, patch: Partial<PhotoLayer> | Partial<TextLayer>, tag: string) => apply((all) => patchLayer(all, id, patch), tag), [apply]);
  const remove = useCallback((id: string) => { apply((all) => removeLayer(all, id), null); setSelected(null); }, [apply]);
  const step = useCallback((direction: "undo" | "redo") => setHistory((h) => (direction === "undo" ? undo(h) : redo(h))), []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "z") { event.preventDefault(); step(event.shiftKey ? "redo" : "undo"); }
      else if (key === "y") { event.preventDefault(); step("redo"); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step]);

  const blocker = useBlocker({ shouldBlockFn: () => dirtyRef.current, enableBeforeUnload: () => dirtyRef.current, withResolver: true });

  function pick(replaceId: string | null) {
    if (photoLoading.current) return;
    replacing.current = replaceId;
    picker.current?.click();
  }
  async function onFile(file: File | undefined) {
    if (!file || photoLoading.current) return;
    photoLoading.current = true;
    setAddingPhoto(true);
    const target = replacing.current;
    let url: string | null = null;
    let source: HTMLImageElement | null = null;
    let photo: HTMLImageElement | null = null;
    try {
      let retainedBytes = image ? image.naturalWidth * image.naturalHeight * 4 : 0;
      for (const stored of assets.values()) retainedBytes += stored.naturalWidth * stored.naturalHeight * 4;
      requirePhotoMemory(retainedBytes, file.size * 8);
      url = URL.createObjectURL(file);
      urls.current.push(url);
      source = await loadImage(url, false);
      if (!active.current) return;
      requirePhotoMemory(retainedBytes, source.naturalWidth * source.naturalHeight * 8 + file.size);
      photo = await prepareEditorPhoto(source, file.type === "image/jpeg");
      if (!active.current) { photo.src = ""; return; }
      const asset = crypto.randomUUID();
      const preparedPhoto = photo;
      setAssets((prev) => new Map(prev).set(asset, preparedPhoto));
      if (target) {
        apply((all) => patchLayer(all, target, { asset, zoom: 1, panX: 0, panY: 0 }), null);
      } else {
        const id = crypto.randomUUID();
        apply((all) => addLayer(all, newPhoto(id, asset, refHeight, photoCount(all))), null);
        setSelected(id);
        setOpen(true);
      }
    } catch {
      if (photo) photo.src = "";
      if (active.current) toast.warning(L("photoResources"));
    } finally {
      if (source) source.src = "";
      if (url) {
        URL.revokeObjectURL(url);
        urls.current = urls.current.filter((value) => value !== url);
      }
      photoLoading.current = false;
      if (active.current) setAddingPhoto(false);
    }
  }
  function addText() {
    const id = crypto.randomUUID();
    apply((all) => addLayer(all, newText(id, L("defaultText"), CARD_FONTS[0]?.value ?? "serif", refHeight, all.filter((l) => l.kind === "text").length)), null);
    setSelected(id);
    setOpen(true);
  }

  async function deliver(requested: Action) {
    if (busy || !image) return;
    let action = requested;
    let fallback = false;
    if (action === "share" && !canShareFiles()) {
      // No native file sharing here: the finished file is offered as a download instead.
      if (!access.download.allowed) { toast.info(t("sh_unsupported")); return; }
      action = "download";
      fallback = true;
    }
    const prepared = ready.current;
    if (action === "share" && prepared && prepared.layers === layers && Date.now() - prepared.at < 60_000) {
      // Authorized and composed a moment ago; the share sheet needs this tap itself.
      ready.current = null;
      const result = await shareMediaFile({ url: "", file: prepared.file, filename: FILE_NAME, mimeType: "image/png" });
      if (!active.current) return;
      if (result === "shared") setSaved(layers);
      else if (result === "unsupported") toast.info(t("sh_unsupported"));
      else if (result === "failed") toast.error(t("sh_failed"));
      return;
    }
    setBusy(requested);
    try {
      // Mode, template permission and marking are read again for every delivery.
      const rule = await authorize({ data: { id: template.id, action } });
      if (!active.current) return;
      if (rule.mode === "held") {
        if (rule.hold) { notifyDeliveryProblem(new Error(holdCode(rule.hold)), t, "sh_failed"); return; }
        toast.error(catalogDeliveryText(rule.reason === "advertisement" ? "advertisement" : "blocked", lang));
        setAccess((prev) => ({ ...prev, [action]: { allowed: false, reason: rule.reason ?? "unavailable" } }));
        return;
      }
      if (rule.sourceKey !== template.sourceKey) { toast.error(L("changed")); return; }
      const file = await composeCardPng({ template: image, layers, assets, fileName: FILE_NAME });
      if (!active.current) return;
      if (action === "download") {
        saveBlobAs(file, file.name);
        setSaved(layers);
        if (fallback) toast.info(L("shareFallback"));
        return;
      }
      const result = await shareMediaFile({ url: "", file, filename: FILE_NAME, mimeType: "image/png" });
      if (!active.current) return;
      if (result === "shared") setSaved(layers);
      else if (result === "unsupported") toast.info(t("sh_unsupported"));
      else if (result === "failed") {
        // Some browsers allow sharing only directly from a tap; the prepared file waits for it.
        ready.current = { file, layers, at: Date.now() };
        toast.info(L("shareAgain"));
      }
    } catch {
      if (active.current) toast.error(L("failed"));
    } finally {
      if (active.current) setBusy(null);
    }
  }

  const blockedReason = !access.download.allowed && !access.share.allowed
    ? catalogDeliveryText(access.download.reason === "advertisement" || access.share.reason === "advertisement" ? "advertisement" : "blocked", lang)
    : null;
  const iconButton = "grid h-9 w-9 shrink-0 place-items-center rounded-full border border-border bg-background text-foreground/80 transition hover:border-primary/40 disabled:opacity-40";
  const tool = "inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground/80 transition hover:border-primary/40 disabled:opacity-40";
  const photos = useMemo(() => photoCount(layers), [layers]);

  return (
    <div className="fixed inset-0 z-50 flex h-dvh flex-col overflow-hidden bg-warm-gradient text-foreground">
      <header className="shrink-0 border-b border-border/60 bg-card/85 px-2 pt-[max(0.25rem,env(safe-area-inset-top))] backdrop-blur sm:px-3">
        <div className="flex min-h-10 items-center gap-1.5 sm:gap-2">
        <Link to="/catalog/create-your-own" className={`${tool} shrink-0`}>
          <ArrowLeft className="h-4 w-4" /><span className="max-sm:sr-only">{L("back")}</span>
        </Link>
        <p className="min-w-0 flex-1 truncate font-display text-sm font-semibold">{templateName(template.names, lang) || L("category")}</p>
        <button type="button" aria-label={L("undo")} title={L("undo")} disabled={history.past.length === 0} onClick={() => step("undo")} className={iconButton}><Undo2 className="h-4 w-4" /></button>
        <button type="button" aria-label={L("redo")} title={L("redo")} disabled={history.future.length === 0} onClick={() => step("redo")} className={iconButton}><Redo2 className="h-4 w-4" /></button>
        </div>
        <div className="mx-auto grid w-full max-w-xl grid-cols-2 gap-2 py-2">
          <button type="button" disabled={busy !== null || !image || !access.download.allowed} onClick={() => void deliver("download")} className="inline-flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-full bg-gold-gradient px-3 py-2 text-sm font-semibold leading-tight text-primary-foreground shadow-warm transition hover:opacity-95 disabled:opacity-50">
            {busy === "download" ? <Loader2 className="h-5 w-5 shrink-0 animate-spin" /> : <Download className="h-5 w-5 shrink-0" />}<span>{L("download")}</span>
          </button>
          <button type="button" disabled={busy !== null || !image || !access.share.allowed} onClick={() => void deliver("share")} className="inline-flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-full bg-gold-gradient px-3 py-2 text-sm font-semibold leading-tight text-primary-foreground shadow-warm transition hover:opacity-95 disabled:opacity-50">
            {busy === "share" ? <Loader2 className="h-5 w-5 shrink-0 animate-spin" /> : <Send className="h-5 w-5 shrink-0" />}<span>{L("share")}</span>
          </button>
        </div>
        <p className="mx-auto max-w-3xl pb-2 text-center text-xs leading-snug text-muted-foreground">{L("temporary")}</p>
      </header>
      <p aria-live="polite" className={busy || blockedReason ? "shrink-0 border-b border-border/60 bg-card/70 px-3 py-1.5 text-center text-xs text-muted-foreground" : "sr-only"}>
        {busy ? L("preparing") : blockedReason}
      </p>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row landscape:flex-row">
        <aside className="order-last flex min-h-0 shrink-0 flex-col border-t border-border/60 bg-card/85 backdrop-blur md:order-first md:w-80 md:border-r md:border-t-0 landscape:order-first landscape:w-72 landscape:border-r landscape:border-t-0">
          <div className="flex shrink-0 flex-wrap items-center gap-2 p-2.5">
            <button type="button" onClick={() => pick(null)} disabled={addingPhoto} className={tool}><ImagePlus className="h-4 w-4" />{L("addPhoto")} <span className="tabular-nums text-muted-foreground">{photos}</span></button>
            <button type="button" onClick={addText} className={tool}><Type className="h-4 w-4" />{L("addText")}</button>
            <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)} className={`${tool} ml-auto md:hidden landscape:hidden ${open ? "border-primary/50 text-primary" : ""}`}>
              <SlidersHorizontal className="h-4 w-4" /><span className="sr-only">{L("settings")}</span>
            </button>
            <input ref={picker} type="file" accept="image/*" hidden onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; void onFile(file); }} />
          </div>
          <div className={`min-h-0 overflow-y-auto overscroll-contain border-t border-border/60 p-3 max-md:portrait:max-h-[38dvh] md:flex-1 landscape:flex-1 ${open ? "" : "max-md:portrait:hidden"}`}>
            {current ? (
              <LayerPanel
                key={current.id}
                layer={current}
                lang={lang}
                refHeight={refHeight}
                onPatch={(patch, field) => change(current.id, patch, `field:${current.id}:${field}`)}
                onRemove={() => remove(current.id)}
                onShift={(direction) => apply((all) => shiftLayer(all, current.id, direction), null)}
                onReplace={() => pick(current.id)}
              />
            ) : (
              <div className="grid gap-2 text-xs text-muted-foreground">
                <p>{L("hint")}</p>
                <p>{L("privacy")}</p>
              </div>
            )}
          </div>
        </aside>

        <main className="min-h-0 min-w-0 flex-1 p-3 sm:p-5">
          {image ? (
            <EditorStage template={image} layers={layers} assets={assets} selected={selected} lang={lang} onSelect={(id) => { setSelected(id); if (id) setOpen(true); }} onChange={change} onRemove={remove} />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-muted-foreground" role={imageError ? "alert" : "status"}>
              {imageError ? (
                <>
                  <p>{L("loadError")}</p>
                  <button type="button" onClick={() => setAttempt((n) => n + 1)} className={tool}>{L("retry")}</button>
                </>
              ) : <p>{L("loading")}</p>}
            </div>
          )}
        </main>
      </div>

      <AlertDialog open={blocker.status === "blocked"}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{L("leaveTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{L("leaveText")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => blocker.reset?.()}>{L("stay")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => blocker.proceed?.()}>{L("leave")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
