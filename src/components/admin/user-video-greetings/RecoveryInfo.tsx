// What both video greeting administration pages show about retention and
// recovery. Every value comes from the server's one recovery rule
// (PvgRecovery); nothing here decides eligibility.
import { pvgTimeLeft, type PvgRecovery } from "@/lib/admin/pvg-projects/model";

type T = (key: string, values?: Record<string, string | number>) => string;

/** One line: "may be restored" or the server's reason why not. */
export function recoveryVerdict(recovery: PvgRecovery, t: T): string {
  if (recovery.eligible) return t("rc_allowed");
  if (recovery.kind === "active") return t("rc_not_applicable");
  return t(`e_${recovery.reason ?? "unavailable"}`);
}

/** "2 d 4 h", "expired", or "not recorded". */
export function recoveryTimeLeft(recovery: PvgRecovery, t: T): string {
  const left = pvgTimeLeft(recovery.deadline);
  if (!left) return recovery.kind === "active" ? "—" : t("rc_no_deadline");
  return left.expired ? t("rc_expired") : t("rc_left", { d: left.days, h: left.hours });
}

/** Physical removal as the persisted records state it; never a guess. */
export function removalText(recovery: PvgRecovery, t: T): string {
  const c = recovery.cleanup;
  if (!c) return recovery.removed ? t("rm_done") : t("rm_none");
  const counts = t("rm_counts", { v: c.verified, a: c.absent, p: c.protected, u: c.unresolved, n: c.total });
  const state = recovery.removed || c.status === "COMPLETED" ? t("rm_done")
    : c.status === "CANCELLED" ? t("rm_cancelled")
    : c.status === "FAILED" || c.status === "NOT_VERIFIED" ? t("rm_failed")
    : t("rm_running");
  return `${state} · ${counts}${c.lastError ? ` · ${c.lastError}` : ""}`;
}

export function RecoveryInfo({ projectId, userId, recovery, t, date }: {
  projectId: string;
  userId: string;
  recovery: PvgRecovery;
  t: T;
  date: (value: string | null) => string;
}) {
  const rows: Array<[string, string, boolean]> = [
    [t("f_project"), projectId, false],
    [t("f_user"), userId, false],
    [t("d_status_raw"), recovery.status || "—", false],
    [t("rc_kind"), t(`rc_kind_${recovery.kind}`), false],
    [t("rc_first_download"), recovery.firstDownloadAt ? date(recovery.firstDownloadAt) : t("rc_no_download"), false],
    [t("rc_deadline"), recovery.deadline ? date(recovery.deadline) : recovery.kind === "active" ? "—" : t("rc_no_deadline"), false],
    [t("rc_time_left"), recoveryTimeLeft(recovery, t), false],
    [t("c_recovery"), recoveryVerdict(recovery, t), !recovery.eligible && recovery.kind !== "active"],
    [t("rc_removal"), removalText(recovery, t), false],
    [t("c_storage"), t(recovery.routing === "r2" ? "st_r2" : "st_legacy"), false],
  ];
  if (recovery.accessRestoredAt) rows.push([t("rc_access_restored"), date(recovery.accessRestoredAt), false]);
  return (
    <div className="space-y-2">
      <dl className="grid gap-x-4 gap-y-2 text-xs sm:grid-cols-2">
        {rows.map(([label, value, warn]) => (
          <div key={label} className="min-w-0">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className={`break-words ${warn ? "text-destructive" : "text-foreground"}`}>{value}</dd>
          </div>
        ))}
      </dl>
      {recovery.reason === "needs_review" && (
        <p className="rounded-lg border border-destructive/40 p-2 text-xs text-foreground">{t("rc_review_note")}</p>
      )}
      {recovery.holds > 0 && <p className="text-xs text-foreground">{t("holds", { n: recovery.holds })}</p>}
    </div>
  );
}
