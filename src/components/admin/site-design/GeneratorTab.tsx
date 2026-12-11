// "AI-генератор": pictures for website design only. The administrator names
// the task; the studio proposes a model that is confirmed to accept it and the
// exact parameters it would receive. A request is sent only after that
// proposal is approved, and a result is only a candidate until it is saved.
import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { RefreshCw, Sparkles, Trash2, Wand2 } from "lucide-react";
import { MEMORY_BOOK_DECORATION_CATEGORIES, categoryLabelKey } from "@/lib/memory-book/decorations";
import { useI18n } from "@/lib/i18n";
import {
  GENERATION_ASPECTS, GENERATION_PROMPT_MAX, type DesignAsset, type GenerationAspect, type GeneratorInfo, type LibraryDecoration,
} from "@/lib/site-design/model";
import {
  FORMAT_CHOICES, GENERATION_TASKS, QUALITY_PREFERENCES, SET_MAX, SET_MIN, SIZE_PREFERENCES, planGeneration, taskRequirements,
  type AspectChoice, type EnginePlan, type FormatChoice, type GenerationTask, type QualityPreference, type SizePreference,
  type TaskInput, type TransparencyChoice,
} from "@/lib/site-design/routing";
import { generateDesignImageFn, loadGeneratorFn, settleGeneratedFn } from "@/lib/site-design/site-design.functions";
import { DecorationEditor } from "./DecorationEditor";
import { GeneratorModelCard } from "./GeneratorModelCard";
import type { StudioPatch } from "./SiteDesignPage";
import { Confirm, StorageBadges, badge, button, card, checkered, danger, errorText, field, fill, hint, label, primary, tagsOf, type T } from "./shared";

const usd = (value: number): string => `$${value.toFixed(value < 0.1 ? 4 : 2)}`;
/** The stored file's real format, read from its bytes on the server. */
const fileFormat = (mime: string): string => (mime === "image/png" ? "PNG" : mime === "image/webp" ? "WebP" : mime === "image/jpeg" ? "JPEG" : mime);
const ASPECT_CHOICES: AspectChoice[] = ["auto", ...GENERATION_ASPECTS];

export function GeneratorTab({ t, onPatch, onLibrary }: { t: T; onPatch: (patch: StudioPatch) => void; onLibrary: (library: LibraryDecoration[]) => void }) {
  const { t: site } = useI18n();
  const load = useServerFn(loadGeneratorFn);
  const generate = useServerFn(generateDesignImageFn);
  const settle = useServerFn(settleGeneratedFn);
  const [info, setInfo] = useState<GeneratorInfo | null>(null);
  const [generated, setGenerated] = useState<DesignAsset[]>([]);
  const [failed, setFailed] = useState(false);
  const [task, setTask] = useState<GenerationTask>("element");
  const [prompt, setPrompt] = useState("");
  /** Null = not answered yet: for a decoration the administrator decides this, the studio never guesses. */
  const [transparency, setTransparency] = useState<TransparencyChoice | null>(null);
  const [aspect, setAspect] = useState<AspectChoice>("auto");
  const [format, setFormat] = useState<FormatChoice>("auto");
  const [size, setSize] = useState<SizePreference>("standard");
  const [quality, setQuality] = useState<QualityPreference>("balanced");
  const [count, setCount] = useState(3);
  const [mode, setMode] = useState<"auto" | "manual">("auto");
  const [manualKey, setManualKey] = useState("");
  const [showIncompatible, setShowIncompatible] = useState(false);
  const [acceptUnverified, setAcceptUnverified] = useState(false);
  const [acceptAlternative, setAcceptAlternative] = useState(false);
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

  const manualAllowed = Boolean(info?.canAssign);
  const manual = mode === "manual" && manualAllowed;
  const taskInput: TaskInput = useMemo(() => ({ task, aspect, format, transparency, size, quality, count }), [task, aspect, format, transparency, size, quality, count]);
  const built = useMemo(() => taskRequirements(taskInput), [taskInput]);
  const requirements = "requirements" in built ? built.requirements : null;
  const clarify = "clarify" in built ? built.clarify : null;
  const plan = useMemo(() => (info && requirements
    ? planGeneration(requirements, info.candidates, { mayUseUnassigned: info.canAssign, manualKey: manual ? manualKey : null, acceptUnverified })
    : null), [info, requirements, manual, manualKey, acceptUnverified]);
  // Manual choice: what each registered model would receive, or why it cannot take this request.
  const manualOptions = useMemo(() => (info && requirements && manual ? info.candidates.map((c) => {
    const own = planGeneration(requirements, info.candidates, { mayUseUnassigned: true, manualKey: c.key, acceptUnverified: true });
    return { candidate: c, plan: own.primary, exclusion: own.excluded.find((e) => e.key === c.key && e.reason !== "unverified") ?? null };
  }) : []), [info, requirements, manual]);
  // An acceptance belongs to one exact proposal; a different proposal withdraws it.
  const proposalMark = plan?.primary ? `${plan.primary.key}|${plan.primary.aspect}|${plan.primary.format}|${plan.primary.resolution}` : "";
  useEffect(() => { setAcceptAlternative(false); }, [proposalMark]);
  useEffect(() => { setAcceptUnverified(false); }, [manualKey, task, aspect, format, transparency, size]);

  const total = requirements?.count ?? 1;
  const ready = Boolean(plan?.primary) && (!plan?.needsAcceptance || acceptAlternative);
  const running = progress !== null;
  const formatName = (f: string) => (f === "native" ? t("gen_format_native") : f.toUpperCase());
  const planLine = (p: EnginePlan) => [
    `${p.aspect}${p.size ? ` (${p.size.width}×${p.size.height})` : ""}`, formatName(p.format),
    p.resolution ?? t("gen_resolution_default"),
  ].join(" · ");

  /** One approval = `total` separate requests, one after another; it stops at the first failure. */
  async function start() {
    setConfirming(false);
    const approved = plan?.primary;
    if (!plan || !approved || !ready) return;
    setNote(null);
    setProgress({ done: 0, total });
    const setId = total > 1 ? crypto.randomUUID() : null;
    let made = 0;
    try {
      for (let i = 1; i <= total; i += 1) {
        const result = await generate({ data: {
          prompt: prompt.trim(), task: taskInput, mode: manual ? "manual" : "auto", manualKey: manual ? manualKey : null,
          approvedPrimary: approved.key, approvedFallbacks: plan.fallbacks.map((f) => f.key), acceptAlternative, confirmUnverified: acceptUnverified,
          setId, setIndex: i, setTotal: total, attemptId: crypto.randomUUID(),
        } });
        if (!result.ok) { setNote({ ok: false, text: `${errorText(t, result.code)} ${made ? fill(t("gen_partial"), { n: made }) : ""}`.trim() }); break; }
        made += 1;
        setGenerated(result.generated);
        setProgress({ done: made, total });
      }
      if (made === total) setNote({ ok: true, text: t("gen_done") });
    } catch {
      setNote({ ok: false, text: t("err_generation_failed") });
    } finally {
      setProgress(null);
      // The proposal may have changed meanwhile (a restriction, a switched-off model): show the current one.
      void reload();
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

  const choose = <V extends string>(text: string, value: V, options: readonly V[], name: (v: V) => string, change: (v: V) => void) => (
    <label className={label}>{text}
      <select className={`${field} mt-1`} value={value} onChange={(e) => { const next = options.find((o) => o === e.target.value); if (next !== undefined) change(next); }}>
        {options.map((o) => <option key={o} value={o}>{name(o)}</option>)}
      </select>
    </label>
  );

  return (
    <div className="space-y-5">
      <section className={card}>
        <h2 className="text-sm font-semibold text-foreground">{t("gen_title")}</h2>
        <p className={`${hint} mt-1`}>{t("rt_intro")}</p>
        {failed && <p role="alert" className="mt-2 text-xs text-destructive">{t("err_unavailable")}</p>}

        <fieldset className="mt-4">
          <legend className={label}>{t("rt_task")}</legend>
          <div className="mt-1 flex flex-wrap gap-2">
            {GENERATION_TASKS.map((g) => (
              <button key={g} type="button" className={task === g ? primary : button} aria-pressed={task === g} onClick={() => setTask(g)}>{t(`rt_task_${g}`)}</button>
            ))}
          </div>
        </fieldset>

        <label className={`${label} mt-4`}>{t("gen_prompt")}
          <textarea className={`${field} mt-1 min-h-24`} value={prompt} maxLength={GENERATION_PROMPT_MAX} onChange={(e) => setPrompt(e.target.value)} placeholder={t("gen_prompt_placeholder")} />
        </label>
        <p className={`${hint} mt-1`}>{t("gen_prompt_hint")}</p>

        {task !== "background" && (
          <fieldset className={`mt-4 rounded-lg border p-3 ${clarify === "transparency" ? "border-amber-500/60" : "border-border/50"}`}>
            <legend className={`${label} px-1`}>{t("rt_transparency")}</legend>
            {(["local", "native", "none"] as const).map((choice) => (
              <label key={choice} className="mt-1 flex items-start gap-2 text-xs text-foreground">
                <input type="radio" name="sd-transparency" className="mt-0.5" checked={transparency === choice} onChange={() => setTransparency(choice)} />
                <span>{t(`rt_tr_${choice}`)}<span className="block text-muted-foreground">{t(`rt_tr_${choice}_hint`)}</span></span>
              </label>
            ))}
          </fieldset>
        )}

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {choose(t("gen_aspect"), aspect, ASPECT_CHOICES, (a) => (a === "auto" ? t("rt_auto") : a), setAspect)}
          {choose(t("rt_size"), size, SIZE_PREFERENCES, (v) => t(`rt_size_${v}`), setSize)}
          {choose(t("rt_quality"), quality, QUALITY_PREFERENCES, (v) => t(`rt_quality_${v}`), setQuality)}
          {choose(t("gen_format"), format, FORMAT_CHOICES, (f) => (f === "auto" ? t("rt_auto") : f.toUpperCase()), setFormat)}
          {task === "set" && (
            <label className={label}>{t("gen_count")}
              <select className={`${field} mt-1`} value={count} onChange={(e) => setCount(Number(e.target.value))}>
                {Array.from({ length: SET_MAX - SET_MIN + 1 }, (_, i) => SET_MIN + i).map((n) => <option key={n} value={n}>{fill(t("gen_count_set"), { n })}</option>)}
              </select>
            </label>
          )}
        </div>
        <p className={`${hint} mt-1`}>{t("rt_quality_hint")}</p>

        <fieldset className="mt-4">
          <legend className={label}>{t("rt_mode")}</legend>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <button type="button" className={!manual ? primary : button} aria-pressed={!manual} onClick={() => setMode("auto")}>{t("rt_mode_auto")}</button>
            <button type="button" className={manual ? primary : button} aria-pressed={manual} disabled={!manualAllowed} onClick={() => setMode("manual")}>{t("rt_mode_manual")}</button>
            {!manualAllowed && <span className={hint}>{t("rt_mode_manual_denied")}</span>}
          </div>
          {manual && requirements && (
            <div className="mt-2 space-y-2">
              <label className={label}>{t("rt_manual_model")}
                <select className={`${field} mt-1`} value={manualKey} onChange={(e) => setManualKey(e.target.value)}>
                  <option value="">{t("rt_manual_pick")}</option>
                  {manualOptions.filter((o) => o.plan || showIncompatible).map((o) => (
                    <option key={o.candidate.key} value={o.candidate.key} disabled={!o.plan}>
                      {o.candidate.label}{o.plan ? (o.plan.unverified.length ? ` — ${t("cap_unverified")}` : "") : ` — ${t(`rt_ex_${o.exclusion?.reason ?? "format"}`)}`}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-2 text-xs text-foreground">
                <input type="checkbox" checked={showIncompatible} onChange={(e) => setShowIncompatible(e.target.checked)} /> {t("rt_manual_show_all")}
              </label>
              {showIncompatible && (
                <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
                  {manualOptions.filter((o) => !o.plan).map((o) => <li key={o.candidate.key}>{o.candidate.label} — {t(`rt_ex_${o.exclusion?.reason ?? "format"}`)}</li>)}
                </ul>
              )}
              <p className={hint}>{t("rt_manual_hint")}</p>
            </div>
          )}
        </fieldset>

        <div className="mt-4 rounded-lg border border-border/50 p-3 text-xs" aria-live="polite">
          <h3 className="font-semibold text-foreground">{t("rt_proposal")}</h3>
          {clarify && <p role="alert" className="mt-1 font-medium text-amber-700 dark:text-amber-400">{t(`rt_clarify_${clarify}`)}</p>}
          {!clarify && !info && !failed && <p className={`${hint} mt-1`}>{t("loading")}</p>}
          {plan && !plan.primary && (
            <>
              <p role="alert" className="mt-1 font-medium text-destructive">{t(manual && !manualKey ? "rt_manual_pick_first" : `rt_block_${plan.blocker ?? "no_compatible"}`)}</p>
              <p className={`${hint} mt-1`}>{t("rt_nothing_sent")}</p>
              {plan.blocker === "transparency_unavailable" && (
                <button type="button" className={`${button} mt-2`} onClick={() => setTransparency("local")}>{t("rt_use_local")}</button>
              )}
              {plan.blocker === "manual_unverified" && (
                <label className="mt-2 flex items-start gap-2 text-foreground">
                  <input type="checkbox" className="mt-0.5" checked={acceptUnverified} onChange={(e) => setAcceptUnverified(e.target.checked)} />
                  <span>{t("cap_accept_unverified")}</span>
                </label>
              )}
              {plan.alternativeAspects.length > 0 && plan.blocker !== "transparency_unavailable" && (
                <p className={`${hint} mt-1`}>{t("rt_alt_aspects")}: {plan.alternativeAspects.join(", ")}</p>
              )}
            </>
          )}
          {plan?.primary && requirements && (
            <dl className="mt-1 space-y-1 text-foreground">
              <div><dt className="inline font-medium">{t("rt_p_model")}: </dt><dd className="inline">{plan.primary.label} <span className="text-muted-foreground">({t(`rt_assigned_${plan.primary.assigned ?? "none"}`)})</span></dd></div>
              <div><dt className="inline font-medium">{t("rt_p_fallback")}: </dt><dd className="inline">{plan.fallbacks.length ? plan.fallbacks.map((f) => `${f.label} [${planLine(f)}]`).join("; ") : t(manual ? "rt_p_fallback_manual" : "rt_p_fallback_none")}</dd></div>
              <div><dt className="inline font-medium">{t("rt_p_params")}: </dt><dd className="inline">{planLine(plan.primary)}{total > 1 ? ` · ${fill(t("gen_count_set"), { n: total })}` : ""}</dd></div>
              {task !== "background" && <div><dt className="inline font-medium">{t("rt_transparency")}: </dt><dd className="inline">{t(`rt_route_${requirements.transparency}`)}</dd></div>}
              <div><dt className="inline font-medium">{t("gen_cost")}: </dt><dd className="inline">{plan.estimateUsd === null ? t("rt_cost_unknown") : `≈ ${usd(plan.estimateUsd)}`}</dd></div>
            </dl>
          )}
          {plan?.primary && plan.primary.unverified.length > 0 && (
            <p className="mt-2 font-medium text-amber-700 dark:text-amber-400">{t("cap_fit_unverified")} ({plan.primary.unverified.map((part) => t(`cap_p_${part}`)).join(", ")})</p>
          )}
          {plan?.primary && plan.needsAcceptance && (
            <label className="mt-2 flex items-start gap-2 text-foreground">
              <input type="checkbox" className="mt-0.5" checked={acceptAlternative} onChange={(e) => setAcceptAlternative(e.target.checked)} />
              <span>{t("rt_accept_size")}</span>
            </label>
          )}
          {plan && plan.excluded.length > 0 && (
            <details className="mt-2">
              <summary className="cursor-pointer text-muted-foreground">{fill(t("rt_excluded"), { n: plan.excluded.length })}</summary>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
                {plan.excluded.map((e) => <li key={e.key}>{e.label} — {t(`rt_ex_${e.reason}`)}{e.parts.length ? ` (${e.parts.map((part) => t(`cap_p_${part}`)).join(", ")})` : ""}</li>)}
              </ul>
            </details>
          )}
          <p className={`${hint} mt-2`}>{t("rt_quality_note")}</p>
        </div>

        <p className={`${hint} mt-2`}>{t("gen_cost_hint")}</p>
        <button type="button" className={`${primary} mt-3`} disabled={running || !ready || prompt.trim().length < 3} onClick={() => setConfirming(true)}>
          <Sparkles className="h-3.5 w-3.5" /> {t("gen_create")}
        </button>
        {progress && <p role="status" className="mt-2 text-xs text-foreground">{fill(t("gen_progress"), { done: progress.done, total: progress.total })}</p>}
        {note && <p role={note.ok ? "status" : "alert"} className={`mt-2 text-xs ${note.ok ? "text-foreground" : "text-destructive"}`}>{note.text}</p>}
      </section>

      <details className="rounded-2xl border border-border/60 bg-card/40 p-3">
        <summary className="cursor-pointer text-sm font-medium text-foreground">{t("rt_models_details")}</summary>
        <div className="mt-3"><GeneratorModelCard t={t} info={info} failed={failed} onInfo={setInfo} /></div>
      </details>

      {editing && (
        <DecorationEditor key={editing.id} t={t} source={{ kind: "generated", id: editing.id, name: editing.name, requireTransparency: editing.generation?.transparency === "local" || editing.generation?.transparency === "native" }} onClose={() => setEditing(null)} onLibrary={onLibrary} onGenerated={setGenerated} />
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
              <p className={`${hint} mt-1`}>{g.generation ? t(g.generation.task ? `rt_task_${g.generation.task}` : `gt_${g.generation.type}`) : ""} · {g.width}×{g.height} · {g.generation?.generator}</p>
              {g.generation && g.generation.problems.length > 0 && (
                <p role="alert" className="mt-1 text-xs font-medium text-destructive">{t("rt_mismatch")}: {g.generation.problems.map((x) => t(`rt_problem_${x}`)).join(", ")}. {t("rt_mismatch_hint")}</p>
              )}
              {g.generation?.transparency === "local" && <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">{t("rt_needs_removal")}</p>}
              <p className={`${hint} mt-1`}>
                {t("gen_file_from_model")}: {fileFormat(g.mimeType)}
                {g.generation?.format && fileFormat(g.mimeType).toLowerCase().replace("jpeg", "jpg") !== g.generation.format ? ` (${fill(t("gen_file_requested"), { format: g.generation.format.toUpperCase() })})` : ""}
              </p>
              {g.mimeType === "image/jpeg" && <p className={`${hint} mt-1`}>{t("gen_jpeg_note")}</p>}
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
                  {g.mimeType !== "image/jpeg" && !g.generation?.problems.length && g.generation?.transparency !== "local" && <button type="button" className={button} disabled={busy} onClick={() => setSaving({ id: g.id, name: g.name.slice(0, 60), category: "other", tags: "" })}>{t("gen_save_library")}</button>}
                  <button type="button" className={button} disabled={busy} onClick={() => setEditing(g)}><Wand2 className="h-3.5 w-3.5" /> {t("gen_open_editor")}</button>
                  {!g.generation?.problems.length && <button type="button" className={button} disabled={busy} onClick={() => void finish(g.id, "background", { name: g.name.slice(0, 60), category: "other", tags: "" })}>{t("gen_save_background")}</button>}
                  <button type="button" className={button} disabled={running || !g.generation} onClick={() => {
                    // The same request goes back into the form, where the proposal and the paid-request approval apply again.
                    const gen = g.generation;
                    if (!gen) return;
                    setTask(GENERATION_TASKS.find((x) => x === gen.task) ?? (gen.type === "background" ? "background" : gen.type === "frame" || gen.type === "border" ? "frame" : "element"));
                    setPrompt(gen.prompt);
                    setAspect(GENERATION_ASPECTS.find((a): a is GenerationAspect => a === gen.aspect) ?? "auto");
                    setTransparency(gen.transparency);
                    setNote({ ok: true, text: t("gen_again_filled") });
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}>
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
        open={confirming} title={t("gen_confirm_title")} confirm={t("rt_approve")} cancel={t("cancel")} onClose={() => setConfirming(false)}
        onConfirm={() => void start()}
        text={plan?.primary ? <>
          <p>{fill(t("gen_confirm_text"), { n: total, model: plan.primary.label })}</p>
          <p>{planLine(plan.primary)}</p>
          <p>{t("rt_p_fallback")}: {plan.fallbacks.length ? plan.fallbacks.map((f) => f.label).join(", ") : t(manual ? "rt_p_fallback_manual" : "rt_p_fallback_none")}</p>
          {plan.primary.unverified.length > 0 && <p>{t("cap_fit_unverified")}</p>}
          <p>{t("gen_cost")}: {plan.estimateUsd === null ? t("rt_cost_unknown") : `≈ ${usd(plan.estimateUsd)}`}</p>
          <p>{t("rt_confirm_note")}</p>
        </> : null}
      />
    </div>
  );
}
