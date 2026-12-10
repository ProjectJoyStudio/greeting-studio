// Confirmation and progress of the manual permanent removal of one or
// several video greetings. Everything shown comes from the server's check of
// each project; the removal is requested project by project, and the server
// checks permission and eligibility again for every one of them.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, Loader2, Trash2, X } from "lucide-react";
import { MANUAL_CONFIRM_WORD } from "@/lib/cleanup/manual-input";
import { permanentlyDeleteUserPvgProject, previewUserPvgDeletion } from "@/lib/admin/pvg-projects/projects.functions";
import { pvgErrorCode, type PvgDeleteResult } from "@/lib/admin/pvg-projects/model";

type T = (key: string, values?: Record<string, string | number>) => string;

const pill = "inline-flex items-center gap-1.5 rounded-full border border-border/60 px-3 py-1.5 text-xs font-medium hover:bg-secondary disabled:opacity-50";

export function PermanentDeleteDialog({ projectIds, t, date, onClose, onChanged }: {
  projectIds: string[];
  t: T;
  date: (value: string | null) => string;
  onClose: () => void;
  /** Called after each project the server answered about, to refresh the lists. */
  onChanged: () => void;
}) {
  const preview = useServerFn(previewUserPvgDeletion);
  const remove = useServerFn(permanentlyDeleteUserPvgProject);
  const [word, setWord] = useState("");
  const [running, setRunning] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, PvgDeleteResult>>({});
  const [started, setStarted] = useState(false);

  const plans = useQuery({
    queryKey: ["admin-pvg-delete-plan", projectIds],
    queryFn: async () => {
      const result = await preview({ data: { projectIds } });
      if (!result.ok) throw new Error(result.code);
      return result.plans;
    },
    retry: false,
    gcTime: 0,
  });

  const eligible = (plans.data ?? []).filter((p) => p.eligible);
  const ready = word === MANUAL_CONFIRM_WORD && eligible.length > 0 && !running && !started;

  async function run() {
    setStarted(true);
    // One project at a time; each answer is shown as the server gave it.
    for (const plan of eligible) {
      setRunning(plan.projectId);
      let result: PvgDeleteResult;
      try {
        const answer = await remove({ data: { projectId: plan.projectId, confirm: word } });
        result = answer.ok ? answer.result : { projectId: plan.projectId, state: "failed", code: answer.code, counts: null };
      } catch (err) {
        result = { projectId: plan.projectId, state: "failed", code: pvgErrorCode(err instanceof Error ? err.message : ""), counts: null };
      }
      setResults((r) => ({ ...r, [plan.projectId]: result }));
      onChanged();
    }
    setRunning(null);
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="pvg-pd-title">
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-destructive/40 bg-card p-5 text-xs shadow-xl">
        <div className="mb-3 grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
          <h3 id="pvg-pd-title" className="flex items-center gap-2 font-[Fraunces] text-lg font-semibold text-foreground">
            <AlertTriangle className="h-5 w-5 shrink-0 text-destructive" /> {t("pd_title")}
          </h3>
          <button type="button" onClick={onClose} disabled={running !== null} aria-label={t("close")} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border/60 hover:bg-secondary disabled:opacity-50">
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="text-sm text-foreground">{t("pd_warn")}</p>
        <ul className="mt-3 space-y-1 text-muted-foreground">
          <li>{t("pd_providers")}</li>
          <li>{t("pd_legacy")}</li>
          <li>{t("pd_extra")}</li>
        </ul>

        {plans.isPending ? (
          <p role="status" className="mt-4 flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> {t("pd_checking")}</p>
        ) : plans.isError ? (
          <p role="alert" className="mt-4 text-sm text-destructive">{t(`e_${pvgErrorCode(plans.error.message)}`)}</p>
        ) : (
          <>
            <p className="mt-4 font-medium text-foreground">{t("pd_summary", { n: plans.data.length, e: eligible.length })}</p>
            <ul className="mt-2 space-y-2">
              {plans.data.map((plan) => {
                const result = results[plan.projectId];
                return (
                  <li key={plan.projectId} className={`rounded-lg border p-3 ${plan.eligible ? "border-border/60" : "border-destructive/40"}`}>
                    <p className="break-all font-medium text-foreground">{t("f_project")}: {plan.projectId}</p>
                    <p className="break-all text-muted-foreground">{t("pd_owner")}: {plan.email ?? "—"} · {plan.userId ?? "—"}</p>
                    {plan.eligible ? (
                      <div className="mt-1 text-muted-foreground">
                        <p className="text-foreground">{t("pd_files", { n: plan.files })}</p>
                        <p>{t("pd_b2", { a: plan.b2Recorded, b: plan.b2Other, c: plan.b2NoRecord })}</p>
                        {plan.keptOutside + plan.keptShared > 0 && <p>{t("pd_kept", { n: plan.keptOutside + plan.keptShared })}</p>}
                        {plan.early && <p className="text-foreground">{t("pd_early", { d: plan.purgeAfter ? date(plan.purgeAfter) : "—" })}</p>}
                        {plan.override?.notDownloaded && <p className="text-destructive">{t("pd_force_undownloaded")}</p>}
                        {plan.override?.accessOpen && <p className="text-destructive">{t("pd_force_access")}</p>}
                        {plan.override?.retentionOpen && <p className="text-destructive">{t("pd_force_retention")}</p>}
                        {plan.operation && plan.operation !== "CANCELLED" && <p>{t("pd_resume", { s: plan.operation })}</p>}
                      </div>
                    ) : (
                      <p className="mt-1 text-destructive">
                        {t("pd_not_eligible")}: {t(`e_${plan.reason ?? "unavailable"}`)}
                        {plan.legacyFiles > 0 ? ` (${plan.legacyFiles})` : ""}
                      </p>
                    )}
                    {running === plan.projectId && (
                      <p role="status" className="mt-2 flex items-center gap-2 text-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> {t("pd_running")}</p>
                    )}
                    {result && (
                      <p role="status" className={`mt-2 font-medium ${result.state === "deleted" ? "text-foreground" : "text-destructive"}`}>
                        {t(`pd_res_${result.state}`)}
                        {result.code ? ` · ${t(`e_${result.code}`)}` : ""}
                        {result.counts ? ` · ${t("pd_counts", { v: result.counts.verified, a: result.counts.absent, p: result.counts.protected, u: result.counts.unresolved })}` : ""}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
            {eligible.length === 0 ? (
              <p className="mt-4 text-sm text-foreground">{t("pd_none_eligible")}</p>
            ) : !started ? (
              <label className="mt-4 grid gap-1 text-sm font-medium text-foreground">
                {t("pd_type", { w: MANUAL_CONFIRM_WORD })}
                <input
                  value={word}
                  onChange={(e) => setWord(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  className="rounded-lg border border-border/60 bg-background px-3 py-2 text-sm"
                />
              </label>
            ) : null}
          </>
        )}

        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button type="button" onClick={onClose} disabled={running !== null} className={pill}>{t(started ? "close" : "cancel")}</button>
          {!started && eligible.length > 0 && (
            <button
              type="button"
              disabled={!ready}
              onClick={() => void run()}
              className="inline-flex items-center gap-2 rounded-full bg-destructive px-4 py-1.5 text-xs font-medium text-destructive-foreground disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" /> {t("pd_run", { n: eligible.length })}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
