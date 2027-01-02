import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/lib/i18n";
import { recoveryCopy, type RecoveryCopyKey } from "@/lib/music/recovery-copy";
import { mp4RecoveryOptions, recoveryReasonValid, RECOVERY_REASON_MAX, type Mp4RecoveryAction } from "@/lib/music/mp4-recovery";
import { recoverCardMp4, refundCardMusic, type getProductMusicAdministration } from "@/lib/music/processing-admin.functions";

type Admin = Awaited<ReturnType<typeof getProductMusicAdministration>>;
type Step = Mp4RecoveryAction | "refund";

/** Failed and unresolved Create Card video files with the Super Admin recovery and refund actions. */
export function Mp4RecoveryList({ data, onSaved }: { data: Admin; onSaved: () => void | Promise<unknown> }) {
  const { lang } = useI18n(); const { t, failure, problem } = recoveryCopy(lang);
  const recover = useServerFn(recoverCardMp4); const refund = useServerFn(refundCardMusic);
  const [open, setOpen] = useState<{ jobId: string; step: Step } | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const jobs = data.mp4.filter(job => job.status === "failed" || job.status === "needs_review");
  const date = (value: string | null) => value ? new Date(value).toLocaleString(lang) : "—";
  async function run(jobId: string, step: Step, credits: number | null) {
    if (busy || !recoveryReasonValid(reason)) return;
    if (step === "refund" && !window.confirm(t("askRefund", { n: credits ?? "—" }))) return;
    setBusy(true);
    try {
      if (step === "refund") { const result = await refund({ data: { jobId, reason } }); toast.success(t("refundDone", { n: result.credits ?? "—" })); }
      else { await recover({ data: { jobId, action: step, reason } }); toast.success(t("done")); }
      setOpen(null); setReason("");
    } catch (error) { toast.error(problem(error)); }
    finally { setBusy(false); await onSaved(); }
  }
  return <div className="space-y-3 border-t border-border pt-3">
    <h4 className="font-medium">{t("title")}</h4>
    {!data.canActivate && <p className="text-xs text-muted-foreground">{t("superOnly")}</p>}
    {!jobs.length && <p className="text-xs text-muted-foreground">{t("none")}</p>}
    {jobs.map(job => {
      const paid = job.music ? { charged: (job.music.charged ?? 0) > 0, refunded: job.music.refunded !== null } : null;
      const options = mp4RecoveryOptions({ status: job.status, providerJobId: job.provider_job_id, recheckAt: job.recheck_at, submittedAt: job.submitted_at, updatedAt: job.updated_at, leaseUntil: job.lease_until, deliveredAt: job.delivered_at, paid }, Date.now());
      const steps: { step: Step; enabled: boolean; hint: RecoveryCopyKey }[] = job.status === "needs_review"
        ? [{ step: "recheck", enabled: options.recheck, hint: "h_recheck" }, { step: "confirm_failed", enabled: options.confirmFailed === "open", hint: options.confirmFailed === "recheck_first" ? "h_recheck_first" : options.confirmFailed === "wait" ? "h_wait" : "h_confirm_failed" }]
        : [{ step: "prepare_again", enabled: options.prepareAgain, hint: options.refund === "refunded" ? "h_refunded" : "h_prepare_again" }, { step: "refund", enabled: options.refund === "open", hint: options.refund === "free_music" ? "h_free" : options.refund === "refunded" ? "h_refunded" : options.refund === "closed" ? "music_refund_not_applicable" : "h_refund" }];
      const active = open?.jobId === job.id ? open.step : null;
      return <div key={job.id} className="space-y-1 rounded-md border border-border p-2 text-xs">
        <p className="break-all">{t("order")}: <span className="font-mono">{job.order_id}</span></p>
        <p className="break-all">{t("customer")}: <span className="font-mono">{job.owner_user_id}</span></p>
        <p>{t("status")}: <b>{t(job.status === "failed" ? "st_failed" : "st_needs_review")}</b> · {date(job.updated_at)}</p>
        <p className="break-words">{t("failure")}: {failure(job.error_code)}{job.error_code ? <span className="text-muted-foreground"> ({job.error_code})</span> : null}</p>
        <p>{t("music")}: {!job.music ? t("library") : job.music.charged === null ? t("charge_unknown") : t("paid", { n: job.music.charged })}{job.music && job.music.refunded !== null ? ` · ${t("refundedNote", { n: job.music.refunded })}` : ""}</p>
        <p>{t("attempts")}: {job.attempts.length ? t("retries", { n: job.retry_count }) : t("noAttempts")}</p>
        {job.attempts.map((attempt, index) => <p key={index} className="break-words pl-3 text-muted-foreground">{t("attempt", { n: index + 1 })}: {failure(attempt.error)} · {date(attempt.completedAt ?? attempt.submittedAt)}</p>)}
        {data.canActivate && <div className="flex flex-wrap gap-2 pt-1">
          {steps.map(({ step, enabled }) => <Button key={step} size="sm" variant={active === step ? "default" : "outline"} disabled={busy || !enabled} onClick={() => { setReason(""); setOpen(active === step ? null : { jobId: job.id, step }); }}>{t(step)}</Button>)}
        </div>}
        {data.canActivate && steps.filter(s => !s.enabled || active === s.step).map(s => <p key={s.step} className="text-muted-foreground">{t(s.step)}: {t(s.hint)}</p>)}
        {data.canActivate && active && <div className="space-y-2 pt-1">
          <label className="block space-y-1"><span>{t("reason")}</span>
            <Textarea value={reason} maxLength={RECOVERY_REASON_MAX} rows={2} disabled={busy} onChange={event => setReason(event.target.value)} />
          </label>
          <p className="text-muted-foreground">{t("reasonHint")}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy || !recoveryReasonValid(reason)} onClick={() => void run(job.id, active, job.music?.charged ?? null)}>{t("apply")}</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => { setOpen(null); setReason(""); }}>{t("cancel")}</Button>
          </div>
        </div>}
      </div>;
    })}
  </div>;
}
