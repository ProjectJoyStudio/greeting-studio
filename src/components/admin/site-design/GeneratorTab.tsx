// "AI-генератор": pictures for website design only. A request is sent only by
// the "Создать" button; a result is only a candidate until it is saved.
import { useCallback, useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { RefreshCw, Sparkles, Trash2, Wand2 } from "lucide-react";
import { MEMORY_BOOK_DECORATION_CATEGORIES, categoryLabelKey } from "@/lib/memory-book/decorations";
import { useI18n } from "@/lib/i18n";
import {
  GENERATION_ASPECTS, GENERATION_PROMPT_MAX, GENERATION_TYPES, type DesignAsset, type GenerationAspect, type GenerationType,
  type GeneratorInfo, type LibraryDecoration,
} from "@/lib/site-design/model";
import { generateDesignImageFn, loadGeneratorFn, settleGeneratedFn } from "@/lib/site-design/site-design.functions";
import { DecorationEditor } from "./DecorationEditor";
import type { StudioPatch } from "./SiteDesignPage";
import { Confirm, StorageBadges, badge, button, card, checkered, danger, errorText, field, fill, hint, label, primary, tagsOf, type T } from "./shared";

const usd = (value: number): string => `$${value.toFixed(value < 0.1 ? 4 : 2)}`;

export function GeneratorTab({ t, onPatch, onLibrary }: { t: T; onPatch: (patch: StudioPatch) => void; onLibrary: (library: LibraryDecoration[]) => void }) {
  const { t: site } = useI18n();
  const load = useServerFn(loadGeneratorFn);
  const generate = useServerFn(generateDesignImageFn);
  const settle = useServerFn(settleGeneratedFn);
  const [info, setInfo] = useState<GeneratorInfo | null>(null);
  const [generated, setGenerated] = useState<DesignAsset[]>([]);
  const [failed, setFailed] = useState(false);
  const [type, setType] = useState<GenerationType>("decoration");
  const [prompt, setPrompt] = useState("");
  const [aspect, setAspect] = useState<GenerationAspect>("1:1");
  const [count, setCount] = useState(1);
  const [confirming, setConfirming] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState<{ id: string; name: string; category: string; tags: string } | null>(null);
  const [editing, setEditing] = useState<DesignAsset | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    try {
      const result = await load();
      if (!result.ok) { setFailed(true); return; }
      setInfo(result.info);
      setGenerated(result.generated);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [load]);
  useEffect(() => { void reload(); }, [reload]);

  const total = type === "background" ? 1 : count;
  const estimate = info?.primary?.costUsd != null ? info.primary.costUsd * total : null;

  /** One click = `total` separate requests, one after another; it stops at the first failure. */
  async function start(request: { type: GenerationType; prompt: string; aspect: GenerationAspect; total: number }) {
    setConfirming(false);
    setNote(null);
    setProgress({ done: 0, total: request.total });
    const setId = request.total > 1 ? crypto.randomUUID() : null;
    let made = 0;
    try {
      for (let i = 1; i <= request.total; i += 1) {
        const result = await generate({ data: { type: request.type, prompt: request.prompt, aspect: request.aspect, setId, setIndex: i, setTotal: request.total, attemptId: crypto.randomUUID() } });
        if (!result.ok) { setNote({ ok: false, text: `${errorText(t, result.code)} ${made ? fill(t("gen_partial"), { n: made }) : ""}`.trim() }); break; }
        made += 1;
        setGenerated(result.generated);
        setProgress({ done: made, total: request.total });
      }
      if (made === request.total) setNote({ ok: true, text: t("gen_done") });
    } catch {
      setNote({ ok: false, text: t("err_generation_failed") });
      void reload();
    } finally {
      setProgress(null);
    }
  }

  async function finish(id: string, action: "library" | "background" | "discard", form: { name: string; category: string; tags: string }) {
    setBusy(true);
    setNote(null);
    try {
      const result = await settle({ data: { id, action, name: form.name.trim(), category: form.category, tags: tagsOf(form.tags), editedBase64: null } });
      if (!result.ok) { setNote({ ok: false, text: errorText(t, result.code) }); return; }
      setGenerated(result.generated);
      onPatch({ backgrounds: result.backgrounds });
      if (result.library) onLibrary(result.library);
      setSaving(null);
      setNote({ ok: true, text: t(action === "library" ? "gen_saved_library" : action === "background" ? "gen_saved_background" : "gen_discarded") });
    } catch {
      setNote({ ok: false, text: t("err_unavailable") });
    } finally {
      setBusy(false);
    }
  }

  const running = progress !== null;
  return (
    <div className="space-y-5">
      <section className={card}>
        <h2 className="text-sm font-semibold text-foreground">{t("gen_model_title")}</h2>
        {failed && <p role="alert" className="mt-2 text-xs text-destructive">{t("err_unavailable")}</p>}
        {info && (
          <dl className="mt-2 space-y-1 text-xs text-foreground">
            <div><dt className="inline font-medium">{t("gen_primary")}: </dt><dd className="inline">{info.primary?.label ?? t("gen_not_selected")}</dd></div>
            <div><dt className="inline font-medium">{t("gen_reserves")}: </dt><dd className="inline">{info.reserves.length ? info.reserves.map((r) => r.label).join(", ") : t("gen_none")}</dd></div>
            <div><dt className="inline font-medium">{t("gen_backup")}: </dt><dd className="inline">{info.backup?.label ?? t("gen_not_selected")}</dd></div>
          </dl>
        )}
        <p className={`${hint} mt-2`}>{t("gen_model_hint")}</p>
        <Link to="/admin/generators" className={`${button} mt-3`}>{t("gen_open_generators")}</Link>
      </section>

      <section className={card}>
        <h2 className="text-sm font-semibold text-foreground">{t("gen_title")}</h2>
        <p className={`${hint} mt-1`}>{t("gen_hint")}</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <label className={label}>{t("gen_type")}
            <select className={`${field} mt-1`} value={type} onChange={(e) => { const next = GENERATION_TYPES.find((g) => g === e.target.value) ?? "decoration"; setType(next); setAspect(next === "background" ? "16:9" : next === "border" ? "16:9" : "1:1"); }}>
              {GENERATION_TYPES.map((g) => <option key={g} value={g}>{t(`gt_${g}`)}</option>)}
            </select>
          </label>
          <label className={label}>{t("gen_aspect")}
            <select className={`${field} mt-1`} value={aspect} onChange={(e) => setAspect(GENERATION_ASPECTS.find((a) => a === e.target.value) ?? "1:1")}>
              {GENERATION_ASPECTS.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </label>
          <label className={label}>{t("gen_count")}
            <select className={`${field} mt-1`} value={total} disabled={type === "background"} onChange={(e) => setCount(Number(e.target.value))}>
              {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n === 1 ? t("gen_count_one") : fill(t("gen_count_set"), { n })}</option>)}
            </select>
          </label>
        </div>
        <label className={`${label} mt-3`}>{t("gen_prompt")}
          <textarea className={`${field} mt-1 min-h-24`} value={prompt} maxLength={GENERATION_PROMPT_MAX} onChange={(e) => setPrompt(e.target.value)} placeholder={t("gen_prompt_placeholder")} />
        </label>
        <p className={`${hint} mt-1`}>{t("gen_prompt_hint")}</p>
        {type !== "background" && <p className={`${hint} mt-1`}>{t("gen_transparent_note")}</p>}
        <p className="mt-2 text-xs text-foreground">{t("gen_cost")}: {estimate === null ? t("gen_cost_unknown") : `≈ ${usd(estimate)}`}</p>
        <p className={hint}>{t("gen_cost_hint")}</p>
        <button type="button" className={`${primary} mt-3`} disabled={running || !info?.primary || prompt.trim().length < 3} onClick={() => setConfirming(true)}>
          <Sparkles className="h-3.5 w-3.5" /> {t("gen_create")}
        </button>
        {info && !info.primary && <p role="alert" className="mt-2 text-xs text-destructive">{t("err_no_generator")}</p>}
        {progress && <p role="status" className="mt-2 text-xs text-foreground">{fill(t("gen_progress"), { done: progress.done, total: progress.total })}</p>}
        {note && <p role={note.ok ? "status" : "alert"} className={`mt-2 text-xs ${note.ok ? "text-foreground" : "text-destructive"}`}>{note.text}</p>}
      </section>

      {editing && (
        <DecorationEditor key={editing.id} t={t} source={{ kind: "generated", id: editing.id, name: editing.name }} onClose={() => setEditing(null)} onLibrary={onLibrary} onGenerated={setGenerated} />
      )}

      <section className={card}>
        <h2 className="text-sm font-semibold text-foreground">{t("gen_results")} · {generated.length}</h2>
        <p className={`${hint} mt-1`}>{t("gen_results_hint")}</p>
        {generated.length === 0 && <p className={`${hint} mt-3`}>{t("gen_results_empty")}</p>}
        <ul className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {generated.map((g) => (
            <li key={g.id} className="rounded-xl border border-border/60 bg-background p-3">
              <div className="flex aspect-video items-center justify-center overflow-hidden rounded-lg border border-border/50 p-1.5" style={checkered}>
                {g.url ? <img src={g.url} alt={g.name} loading="lazy" className="max-h-full max-w-full object-contain" /> : <span className={hint}>{t("lib_no_preview")}</span>}
              </div>
              <p className="mt-2 line-clamp-2 text-xs text-foreground">{g.generation?.prompt ?? g.name}</p>
              <p className={`${hint} mt-1`}>{g.generation ? t(`gt_${g.generation.type}`) : ""} · {g.width}×{g.height} · {g.generation?.generator}</p>
              <p className="mt-1 flex flex-wrap gap-1">
                <span className={badge}>{t(g.hasAlpha ? "lib_alpha_yes" : "lib_alpha_no")}</span>
                <span className={badge}>{t("gen_actual_cost")}: {g.costUsd === null ? t("gen_cost_unknown") : usd(g.costUsd)}</span>
              </p>
              <div className="mt-2"><StorageBadges t={t} storage={g.storage} /></div>

              {saving?.id === g.id ? (
                <div className="mt-3 space-y-2 border-t border-border/50 pt-3">
                  <input className={field} value={saving.name} maxLength={120} onChange={(e) => setSaving({ ...saving, name: e.target.value })} aria-label={t("lib_name")} />
                  <select className={field} value={saving.category} onChange={(e) => setSaving({ ...saving, category: e.target.value })} aria-label={t("lib_category")}>
                    {MEMORY_BOOK_DECORATION_CATEGORIES.map((c) => <option key={c} value={c}>{site(categoryLabelKey(c))}</option>)}
                  </select>
                  <input className={field} value={saving.tags} onChange={(e) => setSaving({ ...saving, tags: e.target.value })} placeholder={t("lib_tags_placeholder")} aria-label={t("lib_tags")} />
                  {!g.hasAlpha && <p className="text-xs text-amber-700 dark:text-amber-400">{t("gen_no_alpha_warning")}</p>}
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={primary} disabled={busy || !saving.name.trim()} onClick={() => void finish(g.id, "library", saving)}>{t("gen_save_library")}</button>
                    <button type="button" className={button} onClick={() => setSaving(null)}>{t("cancel")}</button>
                  </div>
                </div>
              ) : (
                <div className="mt-3 flex flex-wrap gap-2 border-t border-border/50 pt-3">
                  <button type="button" className={button} disabled={busy} onClick={() => setSaving({ id: g.id, name: g.name.slice(0, 60), category: "other", tags: "" })}>{t("gen_save_library")}</button>
                  <button type="button" className={button} disabled={busy} onClick={() => setEditing(g)}><Wand2 className="h-3.5 w-3.5" /> {t("gen_open_editor")}</button>
                  <button type="button" className={button} disabled={busy} onClick={() => void finish(g.id, "background", { name: g.name.slice(0, 60), category: "other", tags: "" })}>{t("gen_save_background")}</button>
                  <button type="button" className={button} disabled={running || !g.generation || !info?.primary} onClick={() => { const gen = g.generation; if (gen) void start({ type: GENERATION_TYPES.find((x) => x === gen.type) ?? "decoration", prompt: gen.prompt, aspect: GENERATION_ASPECTS.find((a) => a === gen.aspect) ?? "1:1", total: 1 }); }}>
                    <RefreshCw className="h-3.5 w-3.5" /> {t("gen_again")}
                  </button>
                  <button type="button" className={danger} disabled={busy} onClick={() => void finish(g.id, "discard", { name: "", category: "other", tags: "" })}><Trash2 className="h-3.5 w-3.5" /> {t("gen_discard")}</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>

      <Confirm
        open={confirming} title={t("gen_confirm_title")} confirm={t("gen_create")} cancel={t("cancel")} onClose={() => setConfirming(false)}
        onConfirm={() => void start({ type, prompt: prompt.trim(), aspect, total })}
        text={<>
          <p>{fill(t("gen_confirm_text"), { n: total, model: info?.primary?.label ?? "" })}</p>
          <p>{t("gen_cost")}: {estimate === null ? t("gen_cost_unknown") : `≈ ${usd(estimate)}`}</p>
        </>}
      />
    </div>
  );
}
