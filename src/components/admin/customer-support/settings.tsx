// Support Settings and Retention: monitoring and alert thresholds, the prepared email
// notification address, one independent retention period per category of support history,
// and the state of automatic cleanup. Admin and Super Admin only; the server checks the
// role for every read and change, and each change goes to the administrative audit log.
// Automatic cleanup and email notifications are locked off in the database.
import { useEffect, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Badge, F, Fields, card, field, fmt, hint } from "@/components/admin/greeting-calendar/shared";
import { Button } from "@/components/ui/button";
import { loadSupportSettingsFn, saveSupportSettingsStage8Fn } from "@/lib/support/stats.functions";
import {
  ALERT_SWITCHES, RETENTION_CATEGORIES, SETTING_LIMITS, retentionOf, shortened,
  type AlertSwitch, type RetentionCategory, type RetentionMap, type SettingsPage, type Stage8Settings,
} from "@/lib/support/stats-model";
import { Back, Frame, Loaded, SUP_QUERY, supErrorText, useSup, useSupQuery, type Tr } from "./pages";

type Numbers = "overdueMinutes" | "workloadThreshold" | "spendWarnPercent" | "cleanupBatch";
const NUMBERS: readonly Numbers[] = ["overdueMinutes", "workloadThreshold", "spendWarnPercent", "cleanupBatch"];
type Form = Record<Numbers, string> & Record<AlertSwitch, boolean> & { emailTo: string; retention: Record<RetentionCategory, string> };

const formOf = (page: Pick<SettingsPage, "settings" | "retention">): Form => ({
  ...(Object.fromEntries(NUMBERS.map((key) => [key, String(page.settings[key])])) as Record<Numbers, string>),
  ...(Object.fromEntries(ALERT_SWITCHES.map((key) => [key, page.settings[key]])) as Record<AlertSwitch, boolean>),
  emailTo: page.settings.emailTo ?? "",
  retention: Object.fromEntries(RETENTION_CATEGORIES.map((c) => [c, page.retention[c] === null ? "" : String(page.retention[c])])) as Record<RetentionCategory, string>,
});

/** When the period of a category starts. */
const BASIS: Record<RetentionCategory, "closure" | "creation" | "end"> = {
  customer_operator: "closure", customer_ai: "closure", attachments: "closure", internal_chat: "creation", internal_notes: "creation",
  assist_history: "end", operator_actions: "creation", ai_records: "creation", kb_history: "creation",
};

function Settings({ page, t }: { page: SettingsPage; t: Tr }) {
  const { lang } = useSup();
  const client = useQueryClient();
  const save = useServerFn(saveSupportSettingsStage8Fn);
  const stored = JSON.stringify({ settings: page.settings, retention: page.retention });
  const [form, setForm] = useState<Form>(() => formOf(page));
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setForm(formOf(JSON.parse(stored) as Pick<SettingsPage, "settings" | "retention">));
    setConfirmed(false);
  }, [stored]);
  const set = (patch: Partial<Form>) => setForm((prev) => ({ ...prev, ...patch }));

  // What the form would save; null = a value that cannot be saved.
  const parsed = ((): { settings: Stage8Settings; retention: RetentionMap } | null => {
    const numbers = {} as Record<Numbers, number>;
    for (const key of NUMBERS) {
      const value = Number(form[key].trim());
      const [min, max] = SETTING_LIMITS[key];
      if (!form[key].trim() || !Number.isInteger(value) || value < min || value > max) return null;
      numbers[key] = value;
    }
    const retention = {} as RetentionMap;
    for (const category of RETENTION_CATEGORIES) {
      const days = retentionOf(form.retention[category]);
      if (days === undefined) return null;
      retention[category] = days;
    }
    const emailTo = form.emailTo.trim() || null;
    if (emailTo !== null && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(emailTo)) return null;
    const switches = Object.fromEntries(ALERT_SWITCHES.map((key) => [key, form[key]])) as Record<AlertSwitch, boolean>;
    return { settings: { ...numbers, ...switches, emailTo }, retention };
  })();
  const shorter = parsed ? shortened(page.retention, parsed.retention) : [];

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!parsed) { toast.error(t("err_invalid")); return; }
    // A shorter period makes records eligible for cleanup earlier: it needs an explicit confirmation.
    if (shorter.length > 0 && !confirmed) { toast.error(t("set_shorter_needed")); return; }
    setBusy(true);
    try {
      const result = await save({ data: { ...parsed, confirmShorter: shorter.length > 0 && confirmed } });
      if (result.ok) toast.success(t("saved")); else toast.error(supErrorText(t, result.code));
    } catch { toast.error(t("action_failed")); } finally {
      setBusy(false);
      void client.invalidateQueries({ queryKey: [SUP_QUERY] });
    }
  };

  const box = (key: Numbers, label: string) => (
    <label className="space-y-1 text-sm text-foreground" htmlFor={`set-${key}`}>
      <span className="block">{label}</span>
      <input id={`set-${key}`} inputMode="numeric" className={`${field} w-full`} value={form[key]} disabled={busy} onChange={(event) => set({ [key]: event.target.value } as Partial<Form>)} />
    </label>
  );
  return (
    <form className="space-y-4" onSubmit={(event) => void submit(event)}>
      <section className={`${card} space-y-3`}>
        <h2 className="text-sm font-semibold text-foreground">{t("set_monitoring")}</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          {box("overdueMinutes", t("set_overdue"))}
          {box("workloadThreshold", t("set_workload"))}
          {box("spendWarnPercent", t("set_warn"))}
        </div>
        <h2 className="text-sm font-semibold text-foreground">{t("set_alerts")}</h2>
        <div className="grid gap-2 sm:grid-cols-2">
          {ALERT_SWITCHES.map((key) => (
            <label key={key} htmlFor={`set-${key}`} className="flex items-start gap-2 text-sm text-foreground">
              <input id={`set-${key}`} type="checkbox" className="mt-0.5 h-4 w-4" checked={form[key]} disabled={busy} onChange={(event) => set({ [key]: event.target.checked } as Partial<Form>)} />
              <span>{t(`set_${key}`)}</span>
            </label>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold text-foreground">{t("set_email")}</h2>
          <Badge tone="muted">{t(page.emailEnabled ? "st_svc_on" : "st_svc_off")}</Badge>
        </div>
        <input type="email" maxLength={200} aria-label={t("set_email_to")} placeholder={t("set_email_to")} className={`${field} w-full sm:max-w-md`} value={form.emailTo} disabled={busy}
          onChange={(event) => set({ emailTo: event.target.value })} />
        <p className={hint}>{t("set_email_locked")}</p>
      </section>

      <section className={`${card} space-y-3`}>
        <h2 className="text-sm font-semibold text-foreground">{t("set_retention")}</h2>
        <p className={hint}>{t("set_retention_hint")}</p>
        <ul className="divide-y divide-border/60">
          {RETENTION_CATEGORIES.map((category) => (
            <li key={category} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-2">
              <label htmlFor={`ret-${category}`} className="min-w-0 text-sm text-foreground">
                <span className="block">{t(`ret_cat_${category}`)}</span>
                <span className={`${hint} block`}>{t(`ret_from_${BASIS[category]}`)}</span>
              </label>
              <span className="flex shrink-0 items-center gap-2">
                <input id={`ret-${category}`} inputMode="numeric" maxLength={9} className={`${field} w-28`} placeholder={t("ret_unlimited")} value={form.retention[category]} disabled={busy}
                  onChange={(event) => set({ retention: { ...form.retention, [category]: event.target.value } })} />
                <span className={hint}>{t("ret_days")}</span>
              </span>
            </li>
          ))}
        </ul>
        <p className={hint}>{t("set_never_deleted")}</p>
        <div role="alert" className={shorter.length ? "space-y-2 rounded-xl border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-foreground" : "hidden"}>
          <p className="font-medium">{t("set_shorter_title")}</p>
          <p>{shorter.map((category) => t(`ret_cat_${category}`)).join("; ")}</p>
          <p className={hint}>{t("set_shorter_text")}</p>
          <label htmlFor="set-shorter" className="flex items-start gap-2">
            <input id="set-shorter" type="checkbox" className="mt-0.5 h-4 w-4" checked={confirmed} disabled={busy} onChange={(event) => setConfirmed(event.target.checked)} />
            <span>{t("set_shorter_confirm")}</span>
          </label>
        </div>
      </section>

      <section className={`${card} space-y-3`}>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold text-foreground">{t("set_cleanup")}</h2>
          <Badge tone={page.cleanupEnabled ? "warn" : "muted"}>{t(page.cleanupEnabled ? "st_svc_on" : "st_svc_off")}</Badge>
        </div>
        <p className={hint}>{t("set_cleanup_locked")}</p>
        <div className="grid gap-3 sm:grid-cols-3">{box("cleanupBatch", t("set_batch"))}</div>
        <Fields>
          <F label={t("set_protected")}>{page.protectedRequests.toLocaleString(lang)}</F>
          <F label={t("set_files_pending")}>{page.filesPending.toLocaleString(lang)}</F>
          <F label={t("set_files_failed")}>{page.filesFailed.toLocaleString(lang)}</F>
        </Fields>
        <h3 className="text-xs font-semibold text-foreground">{t("set_runs")}</h3>
        <p className={page.runs.length ? "hidden" : hint}>{t("set_runs_none")}</p>
        <ul className="space-y-1 text-sm">
          {page.runs.map((run) => (
            <li key={run.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Badge tone={run.status === "completed" ? "good" : run.status === "running" ? "muted" : "bad"}>{t(`set_run_${run.status}`)}</Badge>
              <span className={hint}>{fmt(run.startedAt, lang)}</span>
              <span className="text-foreground">
                {Object.entries(run.counts).filter(([, count]) => count > 0).map(([category, count]) => `${t(`ret_cat_${category}`)}: ${count}`).join("; ")}
              </span>
              <span className={hint}>{t("set_files_done")}: {run.filesDeleted} · {t("set_files_failed")}: {run.filesFailed}{run.error ? ` · ${run.error}` : ""}</span>
            </li>
          ))}
        </ul>
      </section>

      <Button type="submit" size="sm" disabled={busy}><span>{t("save")}</span></Button>
      <p className={hint}>{t("tr_audit")}</p>
    </form>
  );
}

export function SupportSettingsPage() {
  const { t } = useSup();
  const load = useServerFn(loadSupportSettingsFn);
  const q = useSupQuery(["settings8"], () => load());
  return (
    <Frame title={t("nav_settings")} intro={t("set_intro")} back={<Back to="home" t={t} />}>
      <Loaded q={q} t={t}>{(page) => <Settings page={page} t={t} />}</Loaded>
    </Frame>
  );
}
