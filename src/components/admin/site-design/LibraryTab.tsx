// "Библиотека украшений": the one library shared with the Memory Book editor.
import { useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Pencil, Trash2, Upload, Wand2 } from "lucide-react";
import { MEMORY_BOOK_DECORATION_CATEGORIES, categoryLabelKey, toCategory } from "@/lib/memory-book/decorations";
import { useI18n } from "@/lib/i18n";
import { DECORATION_MAX_BYTES, type LibraryDecoration } from "@/lib/site-design/model";
import { deleteDecorationFn, updateDecorationFn, uploadDecorationFn } from "@/lib/site-design/site-design.functions";
import { DecorationEditor } from "./DecorationEditor";
import { Confirm, StorageBadges, badge, button, card, checkered, danger, errorText, field, fileSize, fileToBase64, fill, hint, label, primary, tagsOf, type T } from "./shared";

export function LibraryTab({ t, library, onLibrary }: { t: T; library: LibraryDecoration[]; onLibrary: (library: LibraryDecoration[]) => void }) {
  const { t: site } = useI18n();
  const upload = useServerFn(uploadDecorationFn);
  const update = useServerFn(updateDecorationFn);
  const remove = useServerFn(deleteDecorationFn);
  const fileRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [category, setCategory] = useState<string>("other");
  const [tags, setTags] = useState("");
  const [filter, setFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState({ name: "", category: "other", tags: "" });
  const [original, setOriginal] = useState<LibraryDecoration | null>(null);
  const [deleting, setDeleting] = useState<LibraryDecoration | null>(null);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return library.filter((d) => (filter === "all" || d.category === filter)
      && (!q || d.name.toLowerCase().includes(q) || d.tags.some((tag) => tag.includes(q))));
  }, [library, filter, search]);

  async function run(action: () => Promise<{ ok: true; library: LibraryDecoration[] } | { ok: false; code: string }>, done: string): Promise<boolean> {
    setBusy(true);
    setNote(null);
    try {
      const result = await action();
      if (!result.ok) { setNote({ ok: false, text: errorText(t, result.code) }); return false; }
      onLibrary(result.library);
      setNote({ ok: true, text: done });
      return true;
    } catch {
      setNote({ ok: false, text: t("err_unavailable") });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function onUpload() {
    const file = fileRef.current?.files?.[0];
    if (!file) { setNote({ ok: false, text: t("lib_choose_file") }); return; }
    if (file.size > DECORATION_MAX_BYTES) { setNote({ ok: false, text: t("err_too_large") }); return; }
    const dataBase64 = await fileToBase64(file);
    const ok = await run(() => upload({ data: { name: name.trim() || file.name.replace(/\.[^.]+$/, ""), category, tags: tagsOf(tags), dataBase64 } }), t("lib_uploaded"));
    if (ok) {
      setName("");
      setTags("");
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <div className="space-y-5">
      <section className={card}>
        <h2 className="text-sm font-semibold text-foreground">{t("lib_upload_title")}</h2>
        <p className={`${hint} mt-1`}>{t("lib_upload_hint")}</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className={label}>{t("lib_file")}
            <input ref={fileRef} type="file" accept="image/png,image/webp,image/svg+xml,.svg" className={`${field} mt-1`} />
          </label>
          <label className={label}>{t("lib_name")}
            <input className={`${field} mt-1`} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className={label}>{t("lib_category")}
            <select className={`${field} mt-1`} value={category} onChange={(e) => setCategory(e.target.value)}>
              {MEMORY_BOOK_DECORATION_CATEGORIES.map((c) => <option key={c} value={c}>{site(categoryLabelKey(c))}</option>)}
            </select>
          </label>
          <label className={label}>{t("lib_tags")}
            <input className={`${field} mt-1`} value={tags} onChange={(e) => setTags(e.target.value)} placeholder={t("lib_tags_placeholder")} />
          </label>
        </div>
        <button type="button" className={`${primary} mt-3`} disabled={busy} onClick={() => void onUpload()}><Upload className="h-3.5 w-3.5" /> {t("lib_upload")}</button>
        {note && <p role={note.ok ? "status" : "alert"} className={`mt-2 text-xs ${note.ok ? "text-foreground" : "text-destructive"}`}>{note.text}</p>}
      </section>

      {original && (
        <DecorationEditor
          key={original.id} t={t} source={{ kind: "decoration", id: original.id, name: original.name, fileType: original.fileType }}
          onClose={() => setOriginal(null)} onLibrary={onLibrary}
        />
      )}

      <section className={card}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-foreground">{t("lib_title")} · {library.length}</h2>
            <p className={`${hint} mt-1`}>{t("lib_hint")}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <input className={`${field} w-44`} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("lib_search")} aria-label={t("lib_search")} />
            <select className={`${field} w-44`} value={filter} onChange={(e) => setFilter(e.target.value)} aria-label={t("lib_category")}>
              <option value="all">{t("lib_all")}</option>
              {MEMORY_BOOK_DECORATION_CATEGORIES.map((c) => <option key={c} value={c}>{site(categoryLabelKey(c))}</option>)}
            </select>
          </div>
        </div>

        {shown.length === 0 && <p className={`${hint} mt-4`}>{t("lib_empty")}</p>}
        <ul className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((d) => (
            <li key={d.id} className="rounded-xl border border-border/60 bg-background p-3">
              <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-3">
                <div className="flex aspect-square items-center justify-center overflow-hidden rounded-lg border border-border/50 p-1.5" style={checkered}>
                  {d.url ? <img src={d.url} alt={d.name} loading="lazy" className="max-h-full max-w-full object-contain" /> : <span className={hint}>{t("lib_no_preview")}</span>}
                </div>
                <div className="min-w-0 space-y-1">
                  <p className="truncate text-sm font-medium text-foreground">{d.name}</p>
                  <p className={hint}>{site(categoryLabelKey(toCategory(d.category)))} · {t("lib_version")} {d.version}</p>
                  <p className={hint}>{d.fileType.toUpperCase()} · {d.width && d.height ? `${d.width} × ${d.height}` : "—"} · {fileSize(d.bytes)}</p>
                  <p className={hint}>{t(`lib_origin_${d.origin}`)} · {t(d.hasAlpha === null ? "lib_alpha_unknown" : d.hasAlpha ? "lib_alpha_yes" : "lib_alpha_no")}</p>
                  {d.recolorable && <span className={badge}>{t("lib_recolorable")}</span>}
                  {!d.enabled && <span className={badge}>{t("lib_hidden")}</span>}
                </div>
              </div>
              {d.tags.length > 0 && <p className="mt-2 flex flex-wrap gap-1">{d.tags.map((tag) => <span key={tag} className={badge}>{tag}</span>)}</p>}
              <div className="mt-2"><StorageBadges t={t} storage={d.storage} /></div>

              {editing === d.id ? (
                <div className="mt-3 space-y-2 border-t border-border/50 pt-3">
                  <input className={field} value={form.name} maxLength={120} onChange={(e) => setForm({ ...form, name: e.target.value })} aria-label={t("lib_name")} />
                  <select className={field} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} aria-label={t("lib_category")}>
                    {MEMORY_BOOK_DECORATION_CATEGORIES.map((c) => <option key={c} value={c}>{site(categoryLabelKey(c))}</option>)}
                  </select>
                  <input className={field} value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} placeholder={t("lib_tags_placeholder")} aria-label={t("lib_tags")} />
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={primary} disabled={busy || !form.name.trim()} onClick={() => void run(() => update({ data: { id: d.id, name: form.name.trim(), category: form.category, tags: tagsOf(form.tags) } }), t("saved")).then((ok) => { if (ok) setEditing(null); })}>{t("save")}</button>
                    <button type="button" className={button} onClick={() => setEditing(null)}>{t("cancel")}</button>
                  </div>
                </div>
              ) : (
                <div className="mt-3 flex flex-wrap gap-2 border-t border-border/50 pt-3">
                  <button type="button" className={button} onClick={() => { setEditing(d.id); setForm({ name: d.name, category: d.category, tags: d.tags.join(", ") }); }}><Pencil className="h-3.5 w-3.5" /> {t("lib_rename")}</button>
                  <button type="button" className={button} onClick={() => setOriginal(d)}><Wand2 className="h-3.5 w-3.5" /> {t("lib_edit_original")}</button>
                  <button type="button" className={button} disabled={busy} onClick={() => void run(() => update({ data: { id: d.id, enabled: !d.enabled } }), t("saved"))}>{t(d.enabled ? "lib_hide" : "lib_show")}</button>
                  <button type="button" className={danger} onClick={() => setDeleting(d)}><Trash2 className="h-3.5 w-3.5" /> {t("delete")}</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>

      <Confirm
        open={deleting !== null} busy={busy} title={t("lib_delete_title")} confirm={t("lib_delete_confirm")} cancel={t("cancel")}
        onClose={() => setDeleting(null)}
        onConfirm={() => { const target = deleting; if (target) void run(() => remove({ data: { id: target.id } }), t("lib_deleted")).then(() => setDeleting(null)); }}
        text={<>
          <p className="font-medium text-foreground">{deleting ? fill(t("lib_delete_which"), { name: deleting.name, version: deleting.version }) : ""}</p>
          <p>{t("lib_delete_text")}</p>
        </>}
      />
    </div>
  );
}
