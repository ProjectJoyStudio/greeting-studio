// Original-image editor of the shared decoration library. All picture work
// happens in this browser; the server is called only to load the stored
// picture and to save the result as a new version or a new decoration.
import { useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { RotateCcw, Save, X } from "lucide-react";
import { MEMORY_BOOK_DECORATION_CATEGORIES, categoryLabelKey } from "@/lib/memory-book/decorations";
import { useI18n } from "@/lib/i18n";
import { DECORATION_MAX_BYTES, type DesignAsset, type LibraryDecoration } from "@/lib/site-design/model";
import { loadEditorImageFn, saveEditedDecorationFn, settleGeneratedFn } from "@/lib/site-design/site-design.functions";
import { MIN_TRANSPARENT_SHARE, NO_EDIT, blobUrlOfBase64, canvasOfImage, editedSvg, hasTransparency, loadImage, pngOf, removePlainBackground, renderEdit, textOfBase64, transparentShare, type EditState } from "./image-tools";
import { button, card, checkered, errorText, field, fileToBase64, hint, label, primary, tagsOf, type T } from "./shared";

export type EditorSource =
  | { kind: "decoration"; id: string; name: string; fileType: string }
  /** requireTransparency = the result was asked to be a transparent decoration; it is saved only with really see-through pixels. */
  | { kind: "generated"; id: string; name: string; requireTransparency?: boolean };

export function DecorationEditor({ t, source, onClose, onLibrary, onGenerated }: {
  t: T; source: EditorSource; onClose: () => void;
  onLibrary: (library: LibraryDecoration[]) => void;
  /** After a generator result was saved from here: the remaining results. */
  onGenerated?: (generated: DesignAsset[]) => void;
}) {
  const { t: site } = useI18n();
  const load = useServerFn(loadEditorImageFn);
  const saveEdited = useServerFn(saveEditedDecorationFn);
  const settle = useServerFn(settleGeneratedFn);
  const [stored, setStored] = useState<HTMLCanvasElement | null>(null);
  const [working, setWorking] = useState<HTMLCanvasElement | null>(null);
  /** The stored drawing itself, when the original is a vector file. */
  const [svgText, setSvgText] = useState<string | null>(null);
  const [edit, setEdit] = useState<EditState>(NO_EDIT);
  const [tolerance, setTolerance] = useState(28);
  const [name, setName] = useState(source.name);
  const [category, setCategory] = useState<string>("other");
  const [tags, setTags] = useState("");
  const [state, setState] = useState<"loading" | "ready" | "failed" | "saving">("loading");
  const [error, setError] = useState<string | null>(null);
  const preview = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let alive = true;
    let url: string | null = null;
    void (async () => {
      try {
        const result = await load({ data: { source: source.kind, id: source.id } });
        if (!result.ok) throw new Error(result.code);
        url = blobUrlOfBase64(result.dataBase64, result.mime);
        const vectorFile = result.mime === "image/svg+xml";
        const canvas = canvasOfImage(await loadImage(url), vectorFile ? 1024 : 0);
        if (!alive) return;
        setSvgText(vectorFile ? textOfBase64(result.dataBase64) : null);
        setStored(canvas);
        setWorking(canvas);
        setState("ready");
      } catch (err) {
        if (!alive) return;
        setError(errorText(t, err instanceof Error ? err.message : ""));
        setState("failed");
      } finally {
        if (url) URL.revokeObjectURL(url);
      }
    })();
    return () => { alive = false; };
    // The source of one opened editor never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source.kind, source.id]);

  const result = useMemo(() => (working ? renderEdit(working, edit) : null), [working, edit]);
  const transparent = useMemo(() => (result ? hasTransparency(result) : false), [result]);

  useEffect(() => {
    const canvas = preview.current;
    if (!canvas || !result) return;
    canvas.width = result.width;
    canvas.height = result.height;
    canvas.getContext("2d")?.drawImage(result, 0, 0);
  }, [result]);

  const changed = working !== stored || JSON.stringify(edit) !== JSON.stringify(NO_EDIT);
  // Cutting margins and removing a background need pixels. While neither is
  // used, a vector original is saved as a vector file and stays recolourable.
  const needsPixels = working !== stored || edit.trim;
  const vector = useMemo(() => (svgText && !needsPixels ? editedSvg(svgText, edit) : null), [svgText, needsPixels, edit]);
  /** A recolourable original whose edit could only be saved as a flat picture. */
  const wouldFlatten = svgText !== null && vector === null;
  const set = (patch: Partial<EditState>) => setEdit((current) => ({ ...current, ...patch }));

  async function save(mode: "replace" | "new") {
    if (!result) return;
    setState("saving");
    setError(null);
    try {
      if (mode === "replace" && wouldFlatten) throw new Error("recolor_protected");
      // A white or plain background is not transparency: at least some of the picture must be see-through.
      if (source.kind === "generated" && source.requireTransparency && transparentShare(result) < MIN_TRANSPARENT_SHARE) throw new Error("transparency_missing");
      const blob = vector ? new Blob([vector], { type: "image/svg+xml" }) : await pngOf(result);
      if (blob.size > DECORATION_MAX_BYTES) throw new Error("too_large");
      const dataBase64 = await fileToBase64(blob);
      if (source.kind === "decoration") {
        const saved = await saveEdited({ data: { id: source.id, mode, name: name.trim(), dataBase64 } });
        if (!saved.ok) throw new Error(saved.code);
        onLibrary(saved.library);
      } else {
        const saved = await settle({ data: { id: source.id, action: "library", name: name.trim(), category, tags: tagsOf(tags), editedBase64: dataBase64 } });
        if (!saved.ok) throw new Error(saved.code);
        if (saved.library) onLibrary(saved.library);
        onGenerated?.(saved.generated);
      }
      onClose();
    } catch (err) {
      setError(errorText(t, err instanceof Error ? err.message : ""));
      setState("ready");
    }
  }

  const busy = state === "saving";
  return (
    <section className={`${card} mt-4`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-foreground">{t("ed_title")}: {source.name}</h3>
          <p className={`${hint} mt-1`}>{t(source.kind === "decoration" ? "ed_hint" : "ed_hint_generated")}</p>
          {svgText !== null && !wouldFlatten && <p className="mt-1 text-xs text-foreground">{t("ed_vector_kept")}</p>}
          {wouldFlatten && <p role="status" className="mt-1 text-xs text-amber-700 dark:text-amber-400">{t("ed_vector_flat")}</p>}
        </div>
        <button type="button" className={button} onClick={onClose} disabled={busy}><X className="h-3.5 w-3.5" /> {t("close")}</button>
      </div>

      {state === "loading" && <p className={`${hint} mt-4`}>{t("loading")}</p>}
      {error && <p role="alert" className="mt-3 text-xs text-destructive">{error}</p>}

      {result && (
        <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
          <div>
            <div className="flex max-h-[28rem] items-center justify-center overflow-hidden rounded-xl border border-border/60 p-3" style={checkered}>
              <canvas ref={preview} className="max-h-[26rem] max-w-full object-contain" />
            </div>
            <p className={`${hint} mt-2`}>
              {vector ? t("ed_result_vector") : `PNG · ${result.width} × ${result.height} px`} · {t(transparent ? "ed_transparent_yes" : "ed_transparent_no")}
            </p>
          </div>

          <div className="space-y-4">
            <label className={label}>{t("ed_scale")}: {edit.scale}%
              <input type="range" min={10} max={300} step={1} value={edit.scale} onChange={(e) => set({ scale: Number(e.target.value) })} className="mt-1 w-full" />
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={button} onClick={() => set({ scale: Math.max(10, edit.scale - 10) })}>{t("ed_smaller")}</button>
              <button type="button" className={button} onClick={() => set({ scale: Math.min(300, edit.scale + 10) })}>{t("ed_larger")}</button>
            </div>
            <label className={label}>{t("ed_rotation")}: {edit.rotation}°
              <input type="range" min={-180} max={180} step={1} value={edit.rotation} onChange={(e) => set({ rotation: Number(e.target.value) })} className="mt-1 w-full" />
            </label>
            <label className={label}>{t("ed_opacity")}: {edit.opacity}%
              <input type="range" min={5} max={100} step={1} value={edit.opacity} onChange={(e) => set({ opacity: Number(e.target.value) })} className="mt-1 w-full" />
            </label>
            <fieldset className="space-y-1.5">
              <legend className={label}>{t("ed_canvas")}</legend>
              <label className="flex items-center gap-1.5 text-xs text-foreground"><input type="checkbox" checked={edit.trim} onChange={(e) => set({ trim: e.target.checked })} /> {t("ed_trim")}</label>
              <label className="flex items-center gap-1.5 text-xs text-foreground"><input type="checkbox" checked={edit.square} onChange={(e) => set({ square: e.target.checked })} /> {t("ed_square")}</label>
            </fieldset>
            <fieldset className="space-y-1.5 rounded-lg border border-border/50 p-3">
              <legend className={`${label} px-1`}>{t("ed_bg_title")}</legend>
              <p className={hint}>{t("ed_bg_hint")}</p>
              <label className={label}>{t("ed_bg_tolerance")}: {tolerance}
                <input type="range" min={2} max={90} step={1} value={tolerance} onChange={(e) => setTolerance(Number(e.target.value))} className="mt-1 w-full" />
              </label>
              <button type="button" className={button} disabled={!stored} onClick={() => stored && setWorking(removePlainBackground(stored, tolerance))}>{t("ed_bg_remove")}</button>
            </fieldset>
            <button type="button" className={button} disabled={!changed || busy} onClick={() => { setWorking(stored); setEdit(NO_EDIT); }}>
              <RotateCcw className="h-3.5 w-3.5" /> {t("ed_reset")}
            </button>

            <div className="space-y-2 border-t border-border/50 pt-4">
              <label className={label}>{t("ed_new_name")}
                <input className={`${field} mt-1`} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
              </label>
              {source.kind === "generated" && (
                <>
                  <label className={label}>{t("lib_category")}
                    <select className={`${field} mt-1`} value={category} onChange={(e) => setCategory(e.target.value)}>
                      {MEMORY_BOOK_DECORATION_CATEGORIES.map((c) => <option key={c} value={c}>{site(categoryLabelKey(c))}</option>)}
                    </select>
                  </label>
                  <label className={label}>{t("lib_tags")}
                    <input className={`${field} mt-1`} value={tags} onChange={(e) => setTags(e.target.value)} placeholder={t("lib_tags_placeholder")} />
                  </label>
                </>
              )}
              {source.kind === "decoration" && (
                <>
                  <button type="button" className={`${primary} w-full justify-center`} disabled={!changed || busy || wouldFlatten} onClick={() => void save("replace")}>
                    <Save className="h-3.5 w-3.5" /> {t("ed_save")}
                  </button>
                  <p className={hint}>{t(wouldFlatten ? "ed_save_blocked" : "ed_save_hint")}</p>
                </>
              )}
              <button type="button" className={`${source.kind === "generated" ? primary : button} w-full justify-center`} disabled={busy || !name.trim()} onClick={() => void save("new")}>
                {t("ed_save_new")}
              </button>
              <p className={hint}>{t(wouldFlatten ? "ed_save_new_flat_hint" : "ed_save_new_hint")}</p>
              {busy && <p className={hint}>{t("saving")}</p>}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
