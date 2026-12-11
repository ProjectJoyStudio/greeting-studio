// "Управление фонами": every uploaded theme background with its details, where
// it is used, and the two clearly separate actions — taking it out of THIS
// theme, and permanent deletion from the library and both storage areas.
// Deletion is decided and performed on the server; this panel only shows what
// the server answered and never reports success the server did not confirm.
import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Check, Trash2, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { BackgroundRemovalOutcome, BackgroundStatus, DesignAsset } from "@/lib/site-design/model";
import { deleteBackgroundFn, loadBackgroundManagerFn } from "@/lib/site-design/site-design.functions";
import { StorageBadges, badge, button, checkered, danger, errorText, field, fileSize, fill, hint, primary, type T } from "./shared";

const formatOf = (mime: string): string => (mime === "image/png" ? "PNG" : mime === "image/webp" ? "WebP" : mime === "image/jpeg" ? "JPEG" : mime);
const WORD = "DELETE";

export function BackgroundManager({ t, open, onClose, backgrounds, selectedId, savedId, onChoose, onRemoveFromTheme, onBackgrounds }: {
  t: T; open: boolean; onClose: () => void; backgrounds: DesignAsset[];
  /** The background of the theme being edited (possibly not saved yet), and the one in its saved draft. */
  selectedId: string | null; savedId: string | null;
  onChoose: (id: string) => void; onRemoveFromTheme: () => void; onBackgrounds: (backgrounds: DesignAsset[]) => void;
}) {
  const load = useServerFn(loadBackgroundManagerFn);
  const remove = useServerFn(deleteBackgroundFn);
  const [statuses, setStatuses] = useState<Record<string, BackgroundStatus> | null>(null);
  const [failed, setFailed] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const reload = useCallback(async () => {
    try {
      const result = await load();
      if (!result.ok) { setFailed(true); return; }
      setStatuses(result.statuses);
      onBackgrounds(result.backgrounds);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [load, onBackgrounds]);
  useEffect(() => { if (open) { setNote(null); setDeleting(null); setTyped(""); void reload(); } }, [open, reload]);

  const outcomeText = (outcome: BackgroundRemovalOutcome): { ok: boolean; text: string } => {
    if (outcome.result === "deleted") return { ok: true, text: t("bm_done") };
    if (outcome.result === "partial") return { ok: false, text: fill(t("bm_partial"), { r2: t(`bm_area_${outcome.r2}`), b2: t(`bm_area_${outcome.b2}`) }) };
    if (outcome.result === "not_started") return { ok: false, text: t(outcome.reason === "backup_in_progress" ? "bm_backup_running" : "bm_not_started") };
    if (outcome.result === "in_use") return { ok: false, text: t("bm_v_in_use") };
    if (outcome.result === "ownership_uncertain") return { ok: false, text: t("bm_v_ownership_uncertain") };
    if (outcome.result === "busy") return { ok: false, text: t("bm_v_in_progress") };
    return { ok: true, text: t("bm_already") };
  };

  async function confirmDelete(id: string) {
    if (typed !== WORD) return;
    setBusy(true);
    setNote(null);
    try {
      const result = await remove({ data: { id, confirmation: typed } });
      if (!result.ok) { setNote({ ok: false, text: errorText(t, result.code) }); return; }
      setStatuses(result.statuses);
      onBackgrounds(result.backgrounds);
      if (result.outcome) setNote(outcomeText(result.outcome));
      setDeleting(null);
      setTyped("");
    } catch {
      // The request may have been cut off after the removal began: show what is recorded.
      setNote({ ok: false, text: t("bm_unknown_result") });
      void reload();
    } finally {
      setBusy(false);
    }
  }

  const whereText = (detail: string) => { const text = t(`bm_ref_${detail}`); return text === `bm_ref_${detail}` ? detail : text; };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("bm_title")}</DialogTitle>
          <DialogDescription>{t("bm_intro")}</DialogDescription>
        </DialogHeader>
        {failed && <p role="alert" className="text-xs text-destructive">{t("bm_load_failed")}</p>}
        {note && <p role={note.ok ? "status" : "alert"} className={`text-xs ${note.ok ? "text-foreground" : "text-destructive"}`}>{note.text}</p>}
        {backgrounds.length === 0 && <p className={hint}>{t("bm_empty")}</p>}
        <ul className="space-y-3">
          {backgrounds.map((b) => {
            const status = statuses?.[b.id] ?? null;
            const current = b.id === selectedId;
            // The server sees only saved drafts; a background chosen in this unsaved draft is still in use here.
            const usedHereUnsaved = current && b.id !== savedId;
            const verdict = status?.verdict ?? null;
            const mayDelete = !usedHereUnsaved && (verdict === "eligible" || verdict === "partial");
            return (
              <li key={b.id} className="rounded-xl border border-border/60 bg-background p-3">
                <div className="grid grid-cols-[6rem_minmax(0,1fr)] gap-3">
                  <div className="flex aspect-video items-center justify-center overflow-hidden rounded-lg border border-border/50" style={checkered}>
                    {b.url && !b.removal ? <img src={b.url} alt="" loading="lazy" className="h-full w-full object-cover" /> : <span className={hint}>{t("lib_no_preview")}</span>}
                  </div>
                  <div className="min-w-0 space-y-1">
                    <p className="truncate text-sm font-medium text-foreground">{b.name || b.id.slice(0, 8)}{current && <span className={`${badge} ml-2`}>{t("bm_in_this_theme")}</span>}</p>
                    <p className={hint}>{formatOf(b.mimeType)} · {b.width}×{b.height} · {fileSize(b.bytes)} · {t("bm_uploaded")}: {new Date(b.createdAt).toLocaleDateString()}</p>
                    <StorageBadges t={t} storage={b.storage} />
                    {verdict && (
                      <p className={`text-xs font-medium ${verdict === "eligible" ? "text-foreground" : verdict === "in_use" ? "text-muted-foreground" : "text-amber-700 dark:text-amber-400"}`}>
                        {t(usedHereUnsaved && verdict === "eligible" ? "bm_v_unsaved_here" : `bm_v_${verdict}`)}
                      </p>
                    )}
                    {status && status.references.length > 0 && (
                      <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
                        {status.references.map((r, i) => (
                          <li key={`${r.kind}-${r.id}-${r.detail}-${i}`}>
                            {r.kind === "theme" ? `${t("bm_ref_theme")} «${r.name}» — ${whereText(r.detail)}` : r.kind === "decoration" ? `${t("bm_ref_decoration")} «${r.name}»` : `${t("bm_ref_customer")} (${r.name})`}
                          </li>
                        ))}
                      </ul>
                    )}
                    {verdict === "in_use" && <p className={hint}>{t("bm_in_use_how")}</p>}
                    {status?.operation && verdict === "partial" && (
                      <p className={hint}>
                        R2: {t(`bm_area_${status.operation.r2}`)} · B2: {t(`bm_area_${status.operation.b2}`)} · {fill(t("bm_attempts"), { n: status.operation.attempts })}
                        {status.operation.lastError ? ` · ${status.operation.lastError}` : ""}
                      </p>
                    )}
                  </div>
                </div>

                {deleting === b.id ? (
                  <div className="mt-3 space-y-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3">
                    <p className="text-xs font-medium text-destructive">{t("bm_warning")}</p>
                    <p className={hint}>{b.name || b.id.slice(0, 8)} · {formatOf(b.mimeType)} · {b.width}×{b.height} · {fileSize(b.bytes)}</p>
                    <label className="block text-xs font-medium text-foreground">{fill(t("bm_type_word"), { word: WORD })}
                      <input className={`${field} mt-1`} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} disabled={busy} />
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className={danger} disabled={busy || typed !== WORD} onClick={() => void confirmDelete(b.id)}>
                        <Trash2 className="h-3.5 w-3.5" /> {t(busy ? "bm_deleting" : verdict === "partial" ? "bm_retry" : "bm_delete_confirm")}
                      </button>
                      <button type="button" className={button} disabled={busy} onClick={() => { setDeleting(null); setTyped(""); }}>{t("cancel")}</button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {!current && !b.removal && <button type="button" className={primary} disabled={busy} onClick={() => { onChoose(b.id); onClose(); }}><Check className="h-3.5 w-3.5" /> {t("bm_choose")}</button>}
                    {current && <button type="button" className={button} disabled={busy} onClick={onRemoveFromTheme}><X className="h-3.5 w-3.5" /> {t("bm_remove_from_theme")}</button>}
                    <button type="button" className={danger} disabled={busy || !mayDelete} onClick={() => { setDeleting(b.id); setTyped(""); setNote(null); }}>
                      <Trash2 className="h-3.5 w-3.5" /> {t(verdict === "partial" ? "bm_retry" : "bm_delete")}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        <p className={hint}>{t("bm_footer")}</p>
      </DialogContent>
    </Dialog>
  );
}
