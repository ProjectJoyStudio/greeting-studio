// "AI-генератор": pictures for website design only. A request is sent only by
// the "Создать" button; a result is only a candidate until it is saved.
import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { RefreshCw, Sparkles, Trash2, Wand2 } from "lucide-react";
import { MEMORY_BOOK_DECORATION_CATEGORIES, categoryLabelKey } from "@/lib/memory-book/decorations";
import { useI18n } from "@/lib/i18n";
import {
  GENERATION_ASPECTS, GENERATION_PROMPT_MAX, GENERATION_TYPES, type DesignAsset, type GenerationAspect, type GenerationType,
  type GeneratorInfo, type LibraryDecoration,
} from "@/lib/site-design/model";
import { generateDesignImageFn, loadGeneratorFn, settleGeneratedFn } from "@/lib/site-design/site-design.functions";
import { GENERATION_FORMATS, requestSupport, worstSupport, type ModelCapabilities, type RequestProblem, type RequestedFormat, type Support } from "@/lib/site-design/capabilities";
import { DecorationEditor } from "./DecorationEditor";
import { GeneratorModelCard } from "./GeneratorModelCard";
import type { StudioPatch } from "./SiteDesignPage";
import { Confirm, StorageBadges, badge, button, card, checkered, danger, errorText, field, fill, hint, label, primary, tagsOf, type T } from "./shared";

const usd = (value: number): string => `$${value.toFixed(value < 0.1 ? 4 : 2)}`;
const FORMAT_CHOICES: RequestedFormat[] = [...GENERATION_FORMATS, "native"];
const formatSupport = (cap: ModelCapabilities, format: RequestedFormat): Support =>
  format === "native" ? "supported" : cap.formatSelectable ? cap.formats[format] : "unsupported";
/** The stored file's real format, read from its bytes on the server. */
const fileFormat = (mime: string): string => (mime === "image/png" ? "PNG" : mime === "image/webp" ? "WebP" : mime === "image/jpeg" ? "JPEG" : mime);
interface GenerationForm { type: GenerationType; prompt: string; aspect: GenerationAspect; format: RequestedFormat; resolution: string | null; total: number }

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
  const [format, setFormat] = useState<RequestedFormat>("png");
  /** "" = the model's own default. */
  const [resolution, setResolution] = useState("");
  const [acceptUnverified, setAcceptUnverified] = useState(false);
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

  // Every model that may receive a NEW request (the main one and the reserves
  // sharing its load) must accept the request; the failure reserve is only told apart.
  const pool = useMemo(() => (info ? [info.primary, ...info.reserves] : [])
    .map((c) => info?.candidates.find((k) => k.key === c?.key)).filter((c): c is NonNullable<typeof c> => Boolean(c)), [info]);
  const mainCap = pool[0]?.capabilities ?? null;
  const resolutionChoice = mainCap?.resolutions?.includes(resolution) ? resolution : "";
  const request = useMemo(() => ({ aspect, format, resolution: resolutionChoice || null }), [aspect, format, resolutionChoice]);
  const checks = pool.map((c) => ({ label: c.label, ...requestSupport(c.capabilities, request) }));
  const fit: Support = worstSupport(checks.map((c) => c.state));
  const backupModel = info?.backup ? info.candidates.find((c) => c.key === info.backup?.key) : undefined;
  const backupFit = backupModel ? requestSupport(backupModel.capabilities, request).state : null;
  const size = mainCap?.sizes[aspect];
  const problemText = (parts: RequestProblem[]) => parts.map((p) => t(`cap_p_${p}`)).join(", ");
  const optionNote = (state: Support) => (state === "supported" ? "" : ` — ${t(`cap_${state}`)}`);
  // A confirmation belongs to one exact request; changing the request withdraws it.
  useEffect(() => { setAcceptUnverified(false); }, [aspect, format, resolutionChoice, type, info]);
  const blocked = !info || info.unavailable !== null || fit === "unsupported" || (fit === "unverified" && !acceptUnverified);

  /** One click = `total` separate requests, one after another; it stops at the first failure. */
  async function start(request: GenerationForm) {
    setConfirming(false);
    if (blocked) { setNote({ ok: false, text: t(fit === "unverified" ? "err_unverified_request" : fit === "unsupported" ? "err_unsupported_request" : "err_no_generator") }); return; }
    setNote(null);
    setProgress({ done: 0, total: request.total });
    const setId = request.total > 1 ? crypto.randomUUID() : null;
    let made = 0;
    try {
      for (let i = 1; i <= request.total; i += 1) {
        const result = await generate({ data: { type: request.type, prompt: request.prompt, aspect: request.aspect, setId, setIndex: i, setTotal: request.total, attemptId: crypto.randomUUID(), format: request.format, resolution: request.resolution, confirmUnverified: acceptUnverified } });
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
      <GeneratorModelCard t={t} info={info} failed={failed} onInfo={setInfo} />

      <section className={card}>
        <h2 className="text-sm font-semibold text-foreground">{t("gen_title")}</h2>
        <p className={`${hint} mt-1`}>{t("gen_hint")}</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className={label}>{t("gen_type")}
            <select className={`${field} mt-1`} value={type} onChange={(e) => { const next = GENERATION_TYPES.find((g) => g === e.target.value) ?? "decoration"; setType(next); setAspect(next === "background" ? "16:9" : next === "border" ? "16:9" : "1:1"); setFormat(next === "background" ? "jpg" : "png"); }}>
              {GENERATION_TYPES.map((g) => <option key={g} value={g}>{t(`gt_${g}`)}</option>)}
            </select>
          </label>
          <label className={label}>{t("gen_aspect")}
            <select className={`${field} mt-1`} value={aspect} onChange={(e) => setAspect(GENERATION_ASPECTS.find((a) => a === e.target.value) ?? "1:1")}>
              {GENERATION_ASPECTS.map((a) => {
                const state = worstSupport(pool.map((c) => c.capabilities.aspects[a]));
                return <option key={a} value={a} disabled={state === "unsupported"}>{a}{optionNote(state)}</option>;
              })}
            </select>
          </label>
          <label className={label}>{t("gen_count")}
            <select className={`${field} mt-1`} value={total} disabled={type === "background"} onChange={(e) => setCount(Number(e.target.value))}>
              {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n === 1 ? t("gen_count_one") : fill(t("gen_count_set"), { n })}</option>)}
            </select>
          </label>
          <label className={label}>{t("gen_format")}
            <select className={`${field} mt-1`} value={format} onChange={(e) => setFormat(FORMAT_CHOICES.find((f) => f === e.target.value) ?? "native")}>
              {FORMAT_CHOICES.map((f) => {
                const state = worstSupport(pool.map((c) => formatSupport(c.capabilities, f)));
                return <option key={f} value={f} disabled={state === "unsupported"}>{f === "native" ? t("gen_format_native") : f.toUpperCase()}{optionNote(state)}</option>;
              })}
            </select>
          </label>
          {mainCap?.resolutions && (
            <label className={label}>{t("gen_resolution")}
              <select className={`${field} mt-1`} value={resolutionChoice} onChange={(e) => setResolution(e.target.value)}>
                <option value="">{t("gen_resolution_default")}</option>
                {mainCap.resolutions.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </label>
          )}
        </div>
        {pool.length > 0 && (
          <div className="mt-3 rounded-lg border border-border/50 p-3 text-xs">
            <p className={`font-medium ${fit === "supported" ? "text-foreground" : fit === "unverified" ? "text-amber-700 dark:text-amber-400" : "text-destructive"}`} role={fit === "supported" ? "status" : "alert"}>
              {t(`cap_fit_${fit}`)}
            </p>
            {size && <p className={`${hint} mt-1`}>{fill(t("cap_size_sent"), { w: size.width, h: size.height })}</p>}
            {checks.filter((c) => c.state !== "supported").map((c) => (
              <p key={c.label} className={`${hint} mt-1`}>
                {c.label}: {[c.unsupported.length ? `${t("cap_unsupported")} — ${problemText(c.unsupported)}` : "", c.unverified.length ? `${t("cap_unverified")} — ${problemText(c.unverified)}` : ""].filter(Boolean).join("; ")}
              </p>
            ))}
            {backupModel && backupFit !== "supported" && <p className={`${hint} mt-1`}>{fill(t("cap_backup_skipped"), { model: backupModel.label })}</p>}
            {fit === "unverified" && (
              <label className="mt-2 flex items-start gap-2 text-foreground">
                <input type="checkbox" className="mt-0.5" checked={acceptUnverified} onChange={(e) => setAcceptUnverified(e.target.checked)} />
                <span>{t("cap_accept_unverified")}</span>
              </label>
            )}
            <p className={`${hint} mt-2`}>{t("cap_local_note")}</p>
          </div>
        )}
        <label className={`${label} mt-3`}>{t("gen_prompt")}
          <textarea className={`${field} mt-1 min-h-24`} value={prompt} maxLength={GENERATION_PROMPT_MAX} onChange={(e) => setPrompt(e.target.value)} placeholder={t("gen_prompt_placeholder")} />
        </label>
        <p className={`${hint} mt-1`}>{t("gen_prompt_hint")}</p>
        {type !== "background" && <p className={`${hint} mt-1`}>{t("gen_transparent_note")}</p>}
        <p className="mt-2 text-xs text-foreground">{t("gen_cost")}: {estimate === null ? t("gen_cost_unknown") : `≈ ${usd(estimate)}`}</p>
        <p className={hint}>{t("gen_cost_hint")}</p>
        <button type="button" className={`${primary} mt-3`} disabled={running || blocked || prompt.trim().length < 3} onClick={() => setConfirming(true)}>
          <Sparkles className="h-3.5 w-3.5" /> {t("gen_create")}
        </button>
        {info?.unavailable && <p role="alert" className="mt-2 text-xs text-destructive">{t(info.unavailable === "model_off" ? "gen_state_model_off" : "err_no_generator")}</p>}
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
                  {g.mimeType !== "image/jpeg" && <button type="button" className={button} disabled={busy} onClick={() => setSaving({ id: g.id, name: g.name.slice(0, 60), category: "other", tags: "" })}>{t("gen_save_library")}</button>}
                  <button type="button" className={button} disabled={busy} onClick={() => setEditing(g)}><Wand2 className="h-3.5 w-3.5" /> {t("gen_open_editor")}</button>
                  <button type="button" className={button} disabled={busy} onClick={() => void finish(g.id, "background", { name: g.name.slice(0, 60), category: "other", tags: "" })}>{t("gen_save_background")}</button>
                  <button type="button" className={button} disabled={running || !g.generation || !info || info.unavailable !== null} onClick={() => {
                    // The same request goes back into the form, where the model-aware checks and the paid-request confirmation apply again.
                    const gen = g.generation;
                    if (!gen) return;
                    setType(GENERATION_TYPES.find((x) => x === gen.type) ?? "decoration");
                    setPrompt(gen.prompt);
                    setAspect(GENERATION_ASPECTS.find((a) => a === gen.aspect) ?? "1:1");
                    setFormat(FORMAT_CHOICES.find((f) => f === gen.format) ?? "native");
                    setResolution(gen.resolution ?? "");
                    setCount(1);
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
        open={confirming} title={t("gen_confirm_title")} confirm={t("gen_create")} cancel={t("cancel")} onClose={() => setConfirming(false)}
        onConfirm={() => void start({ type, prompt: prompt.trim(), aspect, format, resolution: resolutionChoice || null, total })}
        text={<>
          <p>{fill(t("gen_confirm_text"), { n: total, model: info?.primary?.label ?? "" })}</p>
          <p>{aspect}{size ? ` · ${size.width}×${size.height}` : ""} · {format === "native" ? t("gen_format_native") : format.toUpperCase()}{resolutionChoice ? ` · ${resolutionChoice}` : ""}</p>
          {fit === "unverified" && <p>{t("cap_fit_unverified")}</p>}
          <p>{t("gen_cost")}: {estimate === null ? t("gen_cost_unknown") : `≈ ${usd(estimate)}`}</p>
        </>}
      />
    </div>
  );
}
