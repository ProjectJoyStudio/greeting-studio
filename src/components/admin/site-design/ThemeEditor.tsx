// One theme's composition. Everything here edits the draft only: moving,
// resizing or turning a placed decoration never touches the library original,
// and nothing reaches the site until "Опубликовать оформление".
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useServerFn } from "@tanstack/react-start";
import { ArrowDown, ArrowUp, Copy, Eye, Images, Monitor, Pencil, Smartphone, Trash2, Upload, X } from "lucide-react";
import { DesignLayers } from "@/components/site/SiteDesignLayer";
import {
  BACKGROUND_MAX_BYTES, LAYER_ANIMATIONS, THEME_CATEGORIES, THEME_MAX_LAYERS, clampThemeLayer, sameDesign,
  type DesignAsset, type LibraryDecoration, type SiteDesignSettings, type SiteTheme, type ThemeCategory, type ThemeDesign, type ThemeLayer,
} from "@/lib/site-design/model";
import { resolveDesignFilesFn, saveThemeDraftFn, themeActionFn, uploadBackgroundFn } from "@/lib/site-design/site-design.functions";
import { BackgroundManager } from "./BackgroundManager";
import type { StudioPatch } from "./SiteDesignPage";
import { SitePreview } from "./SitePreview";
import { Confirm, button, card, checkered, errorText, field, fileToBase64, hint, label, primary, type T } from "./shared";

type Device = "desktop" | "mobile";

/** Quick places: corners, edges and the header strip. */
const PLACES: Array<{ key: string; x: number; y: number }> = [
  { key: "tl", x: 7, y: 12 }, { key: "top", x: 50, y: 9 }, { key: "tr", x: 93, y: 12 },
  { key: "left", x: 5, y: 50 }, { key: "center", x: 50, y: 50 }, { key: "right", x: 95, y: 50 },
  { key: "bl", x: 7, y: 88 }, { key: "bottom", x: 50, y: 92 }, { key: "br", x: 93, y: 88 },
];

export function ThemeEditor({ t, theme, library, backgrounds, settings, onPatch, onClose }: {
  t: T; theme: SiteTheme; library: LibraryDecoration[]; backgrounds: DesignAsset[]; settings: SiteDesignSettings;
  onPatch: (patch: StudioPatch) => void; onClose: () => void;
}) {
  const displayEnabled = settings.enabled;
  const save = useServerFn(saveThemeDraftFn);
  const act = useServerFn(themeActionFn);
  const resolve = useServerFn(resolveDesignFilesFn);
  const uploadBackground = useServerFn(uploadBackgroundFn);
  const [name, setName] = useState(theme.name);
  const [category, setCategory] = useState<ThemeCategory>(theme.category);
  const [design, setDesign] = useState<ThemeDesign>(theme.draft);
  const [picked, setPicked] = useState<string | null>(null);
  const [device, setDevice] = useState<Device>("desktop");
  /** "editor" changes the composition; "site" shows the same unsaved composition on real pages. Switching keeps every change. */
  const [mode, setMode] = useState<"editor" | "site">("editor");
  const [managing, setManaging] = useState(false);
  const [extra, setExtra] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointer: number; layer: string; x: number; y: number; mode: "move" | "size" } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Decorations a draft uses that are no longer offered in the library (an
  // earlier version or a deleted one) still need their address to be drawn.
  useEffect(() => {
    const known = new Set(library.map((d) => d.id));
    if (theme.draft.layers.every((l) => known.has(l.decorationId))) return;
    let alive = true;
    void resolve({ data: { design: theme.draft } }).then((result) => { if (alive && result.ok) setExtra(result.urls); }).catch(() => undefined);
    return () => { alive = false; };
    // Only when another theme is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme.id]);

  // One stable object while nothing changed, so the site preview is not resent on every render.
  const urls = useMemo(() => {
    const all: Record<string, string> = { ...extra };
    for (const d of library) if (d.url) all[d.id] = d.url;
    return all;
  }, [extra, library]);
  const onBackgroundList = useCallback((next: DesignAsset[]) => onPatch({ backgrounds: next }), [onPatch]);
  const background = backgrounds.find((b) => b.id === design.backgroundAssetId) ?? null;
  const dirty = name.trim() !== theme.name || category !== theme.category || !sameDesign(design, theme.draft);
  const selected = design.layers.find((l) => l.id === picked) ?? null;
  const shownLayers = design.layers.filter((l) => l[device]);

  const patchLayer = (id: string, patch: Partial<ThemeLayer>) =>
    setDesign((d) => ({ ...d, layers: d.layers.map((l) => (l.id === id ? clampThemeLayer({ ...l, ...patch }) : l)) }));
  const set = (patch: Partial<ThemeDesign>) => setDesign((d) => ({ ...d, ...patch }));

  function addLayer(decoration: LibraryDecoration) {
    if (design.layers.length >= THEME_MAX_LAYERS) { setNote({ ok: false, text: t("th_too_many") }); return; }
    const layer = clampThemeLayer({ id: crypto.randomUUID().slice(0, 12), decorationId: decoration.id, x: 50, y: 50, size: 12 });
    setDesign((d) => ({ ...d, layers: [...d.layers, layer] }));
    setPicked(layer.id);
  }
  function duplicateLayer(layer: ThemeLayer) {
    if (design.layers.length >= THEME_MAX_LAYERS) return;
    const copy = clampThemeLayer({ ...layer, id: crypto.randomUUID().slice(0, 12), x: layer.x + 4, y: layer.y + 4 });
    setDesign((d) => ({ ...d, layers: [...d.layers, copy] }));
    setPicked(copy.id);
  }
  function moveLayer(id: string, step: -1 | 1) {
    setDesign((d) => {
      const at = d.layers.findIndex((l) => l.id === id);
      const to = at + step;
      const moved = d.layers[at];
      if (!moved || to < 0 || to >= d.layers.length) return d;
      const layers = d.layers.filter((l) => l.id !== id);
      layers.splice(to, 0, moved);
      return { ...d, layers };
    });
  }

  function pointerDown(e: ReactPointerEvent, layer: ThemeLayer, mode: "move" | "size") {
    e.preventDefault();
    e.stopPropagation();
    setPicked(layer.id);
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { pointer: e.pointerId, layer: layer.id, x: e.clientX, y: e.clientY, mode };
  }
  function pointerMove(e: ReactPointerEvent) {
    const d = drag.current;
    const rect = frame.current?.getBoundingClientRect();
    const layer = d ? design.layers.find((l) => l.id === d.layer) : undefined;
    if (!d || d.pointer !== e.pointerId || !rect || !layer) return;
    const dx = ((e.clientX - d.x) / rect.width) * 100;
    const dy = ((e.clientY - d.y) / rect.height) * 100;
    drag.current = { ...d, x: e.clientX, y: e.clientY };
    if (d.mode === "move") patchLayer(layer.id, { x: layer.x + dx, y: layer.y + dy });
    else if (device === "mobile") patchLayer(layer.id, { mobileScale: layer.mobileScale + (dx * 2) / layer.size });
    else patchLayer(layer.id, { size: layer.size + dx * 2 });
  }
  function pointerUp(e: ReactPointerEvent) {
    if (drag.current?.pointer === e.pointerId) drag.current = null;
  }

  async function saveDraft(): Promise<boolean> {
    setBusy(true);
    setNote(null);
    try {
      const result = await save({ data: { id: theme.id, name: name.trim(), category, design } });
      if (!result.ok) { setNote({ ok: false, text: errorText(t, result.code) }); return false; }
      onPatch({ themes: result.themes, settings: result.settings, live: result.live });
      setNote({ ok: true, text: t("th_draft_saved") });
      return true;
    } catch {
      setNote({ ok: false, text: t("err_unavailable") });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function publish() {
    setConfirmPublish(false);
    if (dirty && !(await saveDraft())) return;
    setBusy(true);
    try {
      const result = await act({ data: { id: theme.id, action: "publish" } });
      if (!result.ok) { setNote({ ok: false, text: errorText(t, result.code) }); return; }
      onPatch({ themes: result.themes, settings: result.settings, live: result.live });
      setNote({ ok: true, text: t(displayEnabled ? "th_published" : "th_published_off") });
    } catch {
      setNote({ ok: false, text: t("err_unavailable") });
    } finally {
      setBusy(false);
    }
  }

  async function onBackgroundFile() {
    const file = fileRef.current?.files?.[0];
    if (!file) return;
    if (file.size > BACKGROUND_MAX_BYTES) { setNote({ ok: false, text: t("err_too_large") }); return; }
    setBusy(true);
    setNote(null);
    try {
      const result = await uploadBackground({ data: { name: file.name.replace(/\.[^.]+$/, "").slice(0, 120), dataBase64: await fileToBase64(file) } });
      if (!result.ok) { setNote({ ok: false, text: errorText(t, result.code) }); return; }
      onPatch({ backgrounds: result.backgrounds });
      if (result.id) set({ backgroundAssetId: result.id });
    } catch {
      setNote({ ok: false, text: t("err_unavailable") });
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  const widthOf = (l: ThemeLayer) => (device === "mobile" ? l.size * l.mobileScale : l.size);
  const range = (text: string, value: number, min: number, max: number, step: number, change: (v: number) => void, shown?: string) => (
    <label className={label}>{text}: {shown ?? value}
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => change(Number(e.target.value))} className="mt-1 w-full" />
    </label>
  );

  return (
    <section className={card}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-2">
          <label className={label}>{t("th_name")}
            <input className={`${field} mt-1`} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className={label}>{t("th_category")}
            <select className={`${field} mt-1`} value={category} onChange={(e) => setCategory(e.target.value as ThemeCategory)}>
              {THEME_CATEGORIES.map((c) => <option key={c} value={c}>{t(`cat_${c}`)}</option>)}
            </select>
          </label>
        </div>
        <button type="button" className={button} onClick={onClose} disabled={busy}><X className="h-3.5 w-3.5" /> {t("close")}</button>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2" role="group" aria-label={t("sp_mode")}>
        <button type="button" className={mode === "editor" ? primary : button} onClick={() => setMode("editor")} aria-pressed={mode === "editor"}><Pencil className="h-3.5 w-3.5" /> {t("sp_mode_editor")}</button>
        <button type="button" className={mode === "site" ? primary : button} onClick={() => setMode("site")} aria-pressed={mode === "site"}><Eye className="h-3.5 w-3.5" /> {t("sp_mode_site")}</button>
        <span className={hint}>{t(mode === "editor" ? "sp_mode_editor_hint" : "sp_mode_site_hint")}</span>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className={device === "desktop" ? primary : button} onClick={() => setDevice("desktop")} aria-pressed={device === "desktop"}><Monitor className="h-3.5 w-3.5" /> {t("dev_desktop")}</button>
        <button type="button" className={device === "mobile" ? primary : button} onClick={() => setDevice("mobile")} aria-pressed={device === "mobile"}><Smartphone className="h-3.5 w-3.5" /> {t("dev_mobile")}</button>
        {mode === "editor" && <span className={hint}>{t("th_canvas_hint")}</span>}
      </div>

      <div className="mt-3 grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <div>
          {mode === "site" && (
            <SitePreview t={t} design={design} urls={urls} backgroundUrl={background && !background.removal ? background.url : null} settings={settings} device={device} />
          )}
          <div
            ref={frame}
            hidden={mode !== "editor"}
            className={`relative mx-auto overflow-hidden rounded-xl border border-border/70 bg-background ${device === "desktop" ? "aspect-[16/10] w-full" : "aspect-[9/19] w-full max-w-[19rem]"}`}
            onPointerDown={() => setPicked(null)}
          >
            {/* A stand-in page, so it is visible what the ornaments would cover. */}
            <div className="absolute inset-0 flex flex-col">
              <div className="flex h-[9%] items-center gap-2 border-b border-border/60 bg-background/80 px-[3%]">
                <span className="h-[36%] w-[12%] rounded bg-foreground/25" />
                <span className="ml-auto h-[26%] w-[7%] rounded bg-foreground/15" /><span className="h-[26%] w-[7%] rounded bg-foreground/15" /><span className="h-[26%] w-[7%] rounded bg-foreground/15" />
              </div>
              <div className="flex-1 space-y-[3%] px-[8%] pt-[6%]">
                <div className="mx-auto h-[9%] w-[60%] rounded bg-foreground/20" />
                <div className="mx-auto h-[4%] w-[45%] rounded bg-foreground/10" />
                <div className="mx-auto mt-[4%] h-[8%] w-[22%] rounded-full bg-primary/40" />
                <div className={`mt-[6%] grid gap-[3%] ${device === "desktop" ? "grid-cols-3" : "grid-cols-1"}`}>
                  <div className="aspect-[4/3] rounded-lg bg-foreground/10" /><div className="aspect-[4/3] rounded-lg bg-foreground/10" /><div className="aspect-[4/3] rounded-lg bg-foreground/10" />
                </div>
              </div>
            </div>
            <DesignLayers design={{ ...design, layers: [] }} urls={{}} backgroundUrl={background?.url ?? null} animations={false} frame={device} />
            {shownLayers.map((layer) => {
              const url = urls[layer.decorationId];
              const chosen = layer.id === picked;
              return (
                <div
                  key={layer.id}
                  className={`absolute ${chosen ? "outline-2 outline-primary" : ""}`}
                  style={{
                    left: `${layer.x}%`, top: `${layer.y}%`, width: `${widthOf(layer)}%`, opacity: layer.opacity,
                    transform: `translate(-50%, -50%) rotate(${layer.rotation}deg)`, touchAction: "none", cursor: "move",
                  }}
                  onPointerDown={(e) => pointerDown(e, layer, "move")} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp}
                >
                  {url
                    ? <img src={url} alt="" draggable={false} className="block w-full select-none" style={{ transform: `scaleX(${layer.flip ? -1 : 1})` }} />
                    : <div className="flex aspect-square items-center justify-center rounded border border-dashed border-destructive bg-destructive/10 p-1 text-center text-[10px] text-destructive">{t("th_missing_file")}</div>}
                  {chosen && (
                    <span
                      role="slider" aria-label={t("ly_size")} aria-valuenow={Math.round(widthOf(layer))} tabIndex={-1}
                      className="absolute -bottom-2 -right-2 h-5 w-5 cursor-nwse-resize rounded-full border-2 border-background bg-primary"
                      onPointerDown={(e) => pointerDown(e, layer, "size")} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp}
                    />
                  )}
                </div>
              );
            })}
          </div>

          <h3 className="mt-5 text-xs font-semibold text-foreground">{t("th_add_decoration")}</h3>
          {library.length === 0 && <p className={`${hint} mt-1`}>{t("lib_empty")}</p>}
          <ul className="mt-2 grid grid-cols-5 gap-2 sm:grid-cols-8">
            {library.map((d) => (
              <li key={d.id}>
                <button type="button" title={d.name} aria-label={d.name} onClick={() => addLayer(d)}
                  className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg border border-border/60 p-1 transition hover:border-primary" style={checkered}>
                  {d.url && <img src={d.url} alt="" loading="lazy" className="max-h-full max-w-full object-contain" />}
                </button>
              </li>
            ))}
          </ul>
        </div>

        <div className="space-y-5">
          <fieldset className="space-y-3 rounded-xl border border-border/60 p-3">
            <legend className={`${label} px-1`}>{t("bg_title")}</legend>
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5 text-xs text-foreground">{t("bg_color")}
                <input type="color" value={design.backgroundColor ?? "#ffffff"} onChange={(e) => set({ backgroundColor: e.target.value })} className="h-7 w-10 rounded border border-border/60" />
              </label>
              <button type="button" className={button} disabled={!design.backgroundColor} onClick={() => set({ backgroundColor: null })}>{t("bg_no_color")}</button>
            </div>
            <label className={label}>{t("bg_image")}
              <select className={`${field} mt-1`} value={design.backgroundAssetId ?? ""} onChange={(e) => set({ backgroundAssetId: e.target.value || null })}>
                <option value="">{t("bg_none")}</option>
                {design.backgroundAssetId && !background && <option value={design.backgroundAssetId}>{t("th_missing_file")}</option>}
                {backgrounds.map((b) => <option key={b.id} value={b.id} disabled={b.removal !== null && b.id !== design.backgroundAssetId}>{b.name || b.id.slice(0, 8)} · {b.width}×{b.height}{b.removal ? ` — ${t("bm_being_deleted")}` : ""}</option>)}
              </select>
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={button} disabled={!design.backgroundAssetId} onClick={() => set({ backgroundAssetId: null })}><X className="h-3.5 w-3.5" /> {t("bm_remove_from_theme")}</button>
              <button type="button" className={button} onClick={() => setManaging(true)}><Images className="h-3.5 w-3.5" /> {t("bm_open")}</button>
            </div>
            <label className={label}>{t("bg_upload")}
              <input ref={fileRef} type="file" accept="image/png,image/webp,image/jpeg" className={`${field} mt-1`} disabled={busy} onChange={() => void onBackgroundFile()} />
            </label>
            <p className={hint}><Upload className="mr-1 inline h-3 w-3" />{t("bg_upload_hint")}</p>
            <label className={label}>{t("bg_fit")}
              <select className={`${field} mt-1`} value={design.backgroundFit} onChange={(e) => set({ backgroundFit: e.target.value === "tile" ? "tile" : "cover" })}>
                <option value="cover">{t("bg_fit_cover")}</option>
                <option value="tile">{t("bg_fit_tile")}</option>
              </select>
            </label>
            {range(t("ly_opacity"), Math.round(design.backgroundOpacity * 100), 5, 100, 1, (v) => set({ backgroundOpacity: v / 100 }), `${Math.round(design.backgroundOpacity * 100)}%`)}
            {range(t("bg_overlay"), Math.round(design.sectionOverlay * 100), 0, 100, 1, (v) => set({ sectionOverlay: v / 100 }), `${Math.round(design.sectionOverlay * 100)}%`)}
            {range(t("bg_brightness"), Math.round(design.backgroundBrightness * 100), 30, 170, 1, (v) => set({ backgroundBrightness: v / 100 }), `${Math.round(design.backgroundBrightness * 100)}%`)}
            {range(t("bg_contrast"), Math.round(design.backgroundContrast * 100), 30, 170, 1, (v) => set({ backgroundContrast: v / 100 }), `${Math.round(design.backgroundContrast * 100)}%`)}
            <label className={label}>{t("bg_text")}
              <select className={`${field} mt-1`} value={design.sectionText} onChange={(e) => set({ sectionText: e.target.value === "light" ? "light" : "dark" })}>
                <option value="light">{t("bg_text_light")}</option>
                <option value="dark">{t("bg_text_dark")}</option>
              </select>
            </label>
            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-1.5 text-xs text-foreground"><input type="checkbox" checked={design.backgroundDesktop} onChange={(e) => set({ backgroundDesktop: e.target.checked })} /> {t("dev_desktop")}</label>
              <label className="flex items-center gap-1.5 text-xs text-foreground"><input type="checkbox" checked={design.backgroundMobile} onChange={(e) => set({ backgroundMobile: e.target.checked })} /> {t("dev_mobile")}</label>
            </div>
          </fieldset>

          <fieldset className="space-y-3 rounded-xl border border-border/60 p-3">
            <legend className={`${label} px-1`}>{t("ly_title")} · {design.layers.length}</legend>
            {design.layers.length === 0 && <p className={hint}>{t("ly_empty")}</p>}
            <ul className="space-y-1">
              {[...design.layers].reverse().map((layer) => {
                const d = library.find((item) => item.id === layer.decorationId);
                return (
                  <li key={layer.id}>
                    <button type="button" onClick={() => setPicked(layer.id)}
                      className={`flex w-full items-center gap-2 rounded-md border px-2 py-1 text-left text-xs ${layer.id === picked ? "border-primary bg-primary/10 text-foreground" : "border-border/50 text-muted-foreground hover:bg-muted/40"}`}>
                      <span className="truncate">{d?.name ?? t("ly_earlier_version")}</span>
                      {!layer.desktop && <span className="ml-auto shrink-0">{t("dev_mobile")}</span>}
                      {!layer.mobile && <span className="ml-auto shrink-0">{t("dev_desktop")}</span>}
                    </button>
                  </li>
                );
              })}
            </ul>

            {selected && (
              <div className="space-y-3 border-t border-border/50 pt-3">
                <div className="grid grid-cols-3 gap-1">
                  {PLACES.map((p) => <button key={p.key} type="button" className={`${button} justify-center`} onClick={() => patchLayer(selected.id, { x: p.x, y: p.y })}>{t(`pl_${p.key}`)}</button>)}
                </div>
                {device === "desktop"
                  ? range(t("ly_size"), selected.size, 1, 100, 0.5, (v) => patchLayer(selected.id, { size: v }), `${selected.size}%`)
                  : range(t("ly_mobile_scale"), selected.mobileScale, 0.3, 4, 0.05, (v) => patchLayer(selected.id, { mobileScale: v }), `×${selected.mobileScale}`)}
                {range(t("ly_rotation"), selected.rotation, -180, 180, 1, (v) => patchLayer(selected.id, { rotation: v }), `${selected.rotation}°`)}
                {range(t("ly_opacity"), Math.round(selected.opacity * 100), 5, 100, 1, (v) => patchLayer(selected.id, { opacity: v / 100 }), `${Math.round(selected.opacity * 100)}%`)}
                <label className={label}>{t("ly_animation")}
                  <select className={`${field} mt-1`} value={selected.animation} onChange={(e) => patchLayer(selected.id, { animation: LAYER_ANIMATIONS.find((a) => a === e.target.value) ?? "none" })}>
                    {LAYER_ANIMATIONS.map((a) => <option key={a} value={a}>{t(`an_${a}`)}</option>)}
                  </select>
                </label>
                <div className="flex flex-wrap gap-4">
                  <label className="flex items-center gap-1.5 text-xs text-foreground"><input type="checkbox" checked={selected.flip} onChange={(e) => patchLayer(selected.id, { flip: e.target.checked })} /> {t("ly_flip")}</label>
                  <label className="flex items-center gap-1.5 text-xs text-foreground"><input type="checkbox" checked={selected.desktop} onChange={(e) => patchLayer(selected.id, { desktop: e.target.checked })} /> {t("dev_desktop")}</label>
                  <label className="flex items-center gap-1.5 text-xs text-foreground"><input type="checkbox" checked={selected.mobile} onChange={(e) => patchLayer(selected.id, { mobile: e.target.checked })} /> {t("dev_mobile")}</label>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={button} onClick={() => moveLayer(selected.id, 1)}><ArrowUp className="h-3.5 w-3.5" /> {t("ly_forward")}</button>
                  <button type="button" className={button} onClick={() => moveLayer(selected.id, -1)}><ArrowDown className="h-3.5 w-3.5" /> {t("ly_backward")}</button>
                  <button type="button" className={button} onClick={() => duplicateLayer(selected)}><Copy className="h-3.5 w-3.5" /> {t("duplicate")}</button>
                  <button type="button" className={button} onClick={() => { setDesign((d) => ({ ...d, layers: d.layers.filter((l) => l.id !== selected.id) })); setPicked(null); }}><Trash2 className="h-3.5 w-3.5" /> {t("ly_remove")}</button>
                </div>
              </div>
            )}
          </fieldset>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-border/50 pt-4">
        <button type="button" className={button} disabled={busy || !name.trim() || !dirty} onClick={() => void saveDraft()}>{t("th_save_draft")}</button>
        <button type="button" className={primary} disabled={busy || !name.trim()} onClick={() => setConfirmPublish(true)}>{t("th_publish")}</button>
        {dirty && <span className={hint}>{t("th_unsaved")}</span>}
        {!dirty && theme.pendingChanges && <span className={hint}>{t("th_pending")}</span>}
      </div>
      {note && <p role={note.ok ? "status" : "alert"} className={`mt-2 text-xs ${note.ok ? "text-foreground" : "text-destructive"}`}>{note.text}</p>}

      <BackgroundManager
        t={t} open={managing} onClose={() => setManaging(false)} backgrounds={backgrounds}
        selectedId={design.backgroundAssetId} savedId={theme.draft.backgroundAssetId}
        onChoose={(id) => set({ backgroundAssetId: id })} onRemoveFromTheme={() => set({ backgroundAssetId: null })}
        onBackgrounds={onBackgroundList}
      />

      <Confirm
        open={confirmPublish} busy={busy} title={t("th_publish_title")} confirm={t("th_publish")} cancel={t("cancel")}
        onClose={() => setConfirmPublish(false)} onConfirm={() => void publish()}
        text={<><p>{t("th_publish_text")}</p>{!displayEnabled && <p className="font-medium text-foreground">{t("th_publish_off_note")}</p>}</>}
      />
    </section>
  );
}
