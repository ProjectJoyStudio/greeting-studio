// "Темы оформления": the list of themes, what is on the site now, and the editor.
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Copy, Eye, Monitor, Pencil, Plus, Smartphone, Trash2 } from "lucide-react";
import { DesignLayers } from "@/components/site/SiteDesignLayer";
import {
  EMPTY_THEME_DESIGN, THEME_CATEGORIES, type DesignAsset, type LibraryDecoration, type SiteDesignSettings, type SiteTheme,
  type ThemeCategory, type ThemeDesign,
} from "@/lib/site-design/model";
import { resolveDesignFilesFn, restoreStandardFn, saveThemeDraftFn, themeActionFn } from "@/lib/site-design/site-design.functions";
import type { StudioPatch } from "./SiteDesignPage";
import { SitePreview } from "./SitePreview";
import { ThemeEditor } from "./ThemeEditor";
import { Confirm, badge, button, card, danger, errorText, field, fill, hint, label, primary, type T } from "./shared";

/** A read-only look at one design in a desktop or phone frame. Loads addresses only; changes nothing. */
export function ThemePreview({ t, design, title, settings }: { t: T; design: ThemeDesign; title: string; settings: SiteDesignSettings }) {
  const animations = settings.animations;
  /** "frame" = the bare composition; "site" = the same design on real pages. */
  const [mode, setMode] = useState<"frame" | "site">("site");
  const resolve = useServerFn(resolveDesignFilesFn);
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const [files, setFiles] = useState<{ urls: Record<string, string>; backgroundUrl: string | null; missing: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const mark = JSON.stringify(design);
  useEffect(() => {
    let alive = true;
    setFiles(null);
    setFailed(false);
    void resolve({ data: { design } })
      .then((result) => { if (!alive) return; if (result.ok) setFiles({ urls: result.urls, backgroundUrl: result.backgroundUrl, missing: result.missing.length }); else setFailed(true); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
    // `mark` stands for the design's content.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mark]);
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-foreground">{title}</span>
        <button type="button" className={device === "desktop" ? primary : button} aria-pressed={device === "desktop"} onClick={() => setDevice("desktop")}><Monitor className="h-3.5 w-3.5" /> {t("dev_desktop")}</button>
        <button type="button" className={device === "mobile" ? primary : button} aria-pressed={device === "mobile"} onClick={() => setDevice("mobile")}><Smartphone className="h-3.5 w-3.5" /> {t("dev_mobile")}</button>
        <button type="button" className={mode === "site" ? primary : button} aria-pressed={mode === "site"} onClick={() => setMode("site")}>{t("sp_mode_site")}</button>
        <button type="button" className={mode === "frame" ? primary : button} aria-pressed={mode === "frame"} onClick={() => setMode("frame")}>{t("sp_mode_frame")}</button>
      </div>
      {failed && <p role="alert" className="mt-2 text-xs text-destructive">{t("err_unavailable")}</p>}
      {files && files.missing > 0 && <p role="alert" className="mt-2 text-xs text-destructive">{fill(t("pv_missing"), { n: files.missing })}</p>}
      {mode === "site" && files && (
        <div className="mt-3"><SitePreview t={t} design={design} urls={files.urls} backgroundUrl={files.backgroundUrl} settings={settings} device={device} /></div>
      )}
      {mode === "frame" && (
      <div className={`relative mx-auto mt-3 overflow-hidden rounded-xl border border-border/70 bg-background ${device === "desktop" ? "aspect-[16/10] w-full max-w-3xl" : "aspect-[9/19] w-full max-w-[17rem]"}`}>
        <div className="absolute inset-0 flex flex-col">
          <div className="h-[9%] border-b border-border/60 bg-background/80" />
          <div className="flex-1 space-y-[3%] px-[8%] pt-[6%]">
            <div className="mx-auto h-[9%] w-[60%] rounded bg-foreground/20" />
            <div className="mx-auto h-[4%] w-[45%] rounded bg-foreground/10" />
            <div className="mx-auto mt-[4%] h-[8%] w-[22%] rounded-full bg-primary/40" />
          </div>
        </div>
        {files && <DesignLayers design={design} urls={files.urls} backgroundUrl={files.backgroundUrl} animations={animations} frame={device} />}
      </div>
      )}
      {mode === "frame" && <p className={`${hint} mt-2`}>{t("pv_hint")}</p>}
    </div>
  );
}

export function ThemesTab({ t, themes, settings, live, library, backgrounds, onPatch }: {
  t: T; themes: SiteTheme[]; settings: SiteDesignSettings; live: { id: string; via: "schedule" | "manual" } | null;
  library: LibraryDecoration[]; backgrounds: DesignAsset[]; onPatch: (patch: StudioPatch) => void;
}) {
  const save = useServerFn(saveThemeDraftFn);
  const act = useServerFn(themeActionFn);
  const restore = useServerFn(restoreStandardFn);
  const [name, setName] = useState("");
  const [category, setCategory] = useState<ThemeCategory>("custom");
  const [editing, setEditing] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ id: string; source: "draft" | "published" } | null>(null);
  const [deleting, setDeleting] = useState<SiteTheme | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const liveTheme = live ? themes.find((x) => x.id === live.id) ?? null : null;
  const edited = themes.find((x) => x.id === editing) ?? null;
  const previewed = preview ? themes.find((x) => x.id === preview.id) ?? null : null;
  const previewDesign = previewed ? (preview?.source === "published" ? previewed.published : previewed.draft) : null;

  type Result = { ok: true; themes: SiteTheme[]; settings: SiteDesignSettings; live: typeof live; id?: string } | { ok: false; code: string };
  async function run(action: () => Promise<Result>, done: string): Promise<string | true | null> {
    setBusy(true);
    setNote(null);
    try {
      const result = await action();
      if (!result.ok) { setNote({ ok: false, text: errorText(t, result.code) }); return null; }
      onPatch({ themes: result.themes, settings: result.settings, live: result.live });
      setNote({ ok: true, text: done });
      return result.id ?? true;
    } catch {
      setNote({ ok: false, text: t("err_unavailable") });
      return null;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <section className={card}>
        <h2 className="text-sm font-semibold text-foreground">{t("th_now_title")}</h2>
        <p className="mt-1 text-sm text-foreground">
          {!settings.enabled ? t("th_now_off") : liveTheme ? fill(t(live?.via === "schedule" ? "th_now_schedule" : "th_now_manual"), { name: liveTheme.name }) : t("th_now_standard")}
        </p>
        {!settings.enabled && liveTheme && <p className={`${hint} mt-1`}>{fill(t("th_now_waiting"), { name: liveTheme.name })}</p>}
        <div className="mt-3 flex flex-wrap gap-2">
          {liveTheme && <button type="button" className={button} onClick={() => setPreview({ id: liveTheme.id, source: "published" })}><Eye className="h-3.5 w-3.5" /> {t("th_preview_current")}</button>}
          <button type="button" className={button} disabled={busy || !settings.manualThemeId} onClick={() => setRestoring(true)}>{t("th_restore")}</button>
        </div>
        <p className={`${hint} mt-2`}>{t("th_restore_hint")}</p>
      </section>

      <section className={card}>
        <h2 className="text-sm font-semibold text-foreground">{t("th_new_title")}</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,14rem)_auto] sm:items-end">
          <label className={label}>{t("th_name")}
            <input className={`${field} mt-1`} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className={label}>{t("th_category")}
            <select className={`${field} mt-1`} value={category} onChange={(e) => setCategory(e.target.value as ThemeCategory)}>
              {THEME_CATEGORIES.map((c) => <option key={c} value={c}>{t(`cat_${c}`)}</option>)}
            </select>
          </label>
          <button type="button" className={primary} disabled={busy || !name.trim()}
            onClick={() => void run(() => save({ data: { id: null, name: name.trim(), category, design: EMPTY_THEME_DESIGN } }), t("th_created")).then((id) => { if (typeof id === "string") { setName(""); setEditing(id); } })}>
            <Plus className="h-3.5 w-3.5" /> {t("th_create")}
          </button>
        </div>
        <p className={`${hint} mt-2`}>{t("th_new_hint")}</p>
        {note && <p role={note.ok ? "status" : "alert"} className={`mt-2 text-xs ${note.ok ? "text-foreground" : "text-destructive"}`}>{note.text}</p>}
      </section>

      {edited && (
        <ThemeEditor key={edited.id} t={t} theme={edited} library={library} backgrounds={backgrounds} settings={settings} onPatch={onPatch} onClose={() => setEditing(null)} />
      )}

      {previewed && previewDesign && (
        <section className={card}>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <button type="button" className={preview?.source === "draft" ? primary : button} onClick={() => setPreview({ id: previewed.id, source: "draft" })}>{t("pv_draft")}</button>
            <button type="button" className={preview?.source === "published" ? primary : button} disabled={!previewed.published} onClick={() => setPreview({ id: previewed.id, source: "published" })}>{t("pv_published")}</button>
            <button type="button" className={`${button} ml-auto`} onClick={() => setPreview(null)}>{t("close")}</button>
          </div>
          <ThemePreview t={t} design={previewDesign} title={previewed.name} settings={settings} />
        </section>
      )}

      <section className={card}>
        <h2 className="text-sm font-semibold text-foreground">{t("th_list")} · {themes.length}</h2>
        {themes.length === 0 && <p className={`${hint} mt-2`}>{t("th_empty")}</p>}
        <ul className="mt-3 space-y-3">
          {themes.map((theme) => (
            <li key={theme.id} className="rounded-xl border border-border/60 bg-background p-3">
              <div className="flex flex-wrap items-center gap-2">
                <p className="min-w-0 truncate text-sm font-medium text-foreground">{theme.name}</p>
                <span className={badge}>{t(`cat_${theme.category}`)}</span>
                {live?.id === theme.id && settings.enabled && <span className={`${badge} border-primary/60 text-primary`}>{t(live.via === "schedule" ? "th_badge_schedule" : "th_badge_manual")}</span>}
                {settings.manualThemeId === theme.id && live?.id !== theme.id && <span className={badge}>{t("th_badge_chosen")}</span>}
                {!theme.published && <span className={badge}>{t("th_badge_draft")}</span>}
                {theme.pendingChanges && <span className={badge}>{t("th_pending")}</span>}
                {theme.schedule.enabled && <span className={badge}>{t("th_badge_scheduled")}</span>}
              </div>
              <p className={`${hint} mt-1`}>{fill(t("th_meta"), { n: theme.draft.layers.length })}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" className={button} onClick={() => setEditing(theme.id)}><Pencil className="h-3.5 w-3.5" /> {t("edit")}</button>
                <button type="button" className={button} onClick={() => setPreview({ id: theme.id, source: "draft" })}><Eye className="h-3.5 w-3.5" /> {t("th_preview")}</button>
                <button type="button" className={button} disabled={busy} onClick={() => void run(() => act({ data: { id: theme.id, action: "duplicate" } }), t("th_duplicated"))}><Copy className="h-3.5 w-3.5" /> {t("duplicate")}</button>
                <button type="button" className={danger} disabled={busy} onClick={() => setDeleting(theme)}><Trash2 className="h-3.5 w-3.5" /> {t("delete")}</button>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <Confirm
        open={deleting !== null} busy={busy} title={t("th_delete_title")} confirm={t("delete")} cancel={t("cancel")} onClose={() => setDeleting(null)}
        onConfirm={() => { const target = deleting; if (target) void run(() => act({ data: { id: target.id, action: "delete" } }), t("th_deleted")).then(() => { setDeleting(null); if (editing === target.id) setEditing(null); }); }}
        text={<><p className="font-medium text-foreground">{deleting?.name}</p><p>{t("th_delete_text")}</p></>}
      />
      <Confirm
        open={restoring} busy={busy} title={t("th_restore")} confirm={t("th_restore")} cancel={t("cancel")} onClose={() => setRestoring(false)}
        onConfirm={() => void run(() => restore(), t("th_restored")).then(() => setRestoring(false))}
        text={<p>{t("th_restore_text")}</p>}
      />
    </div>
  );
}
