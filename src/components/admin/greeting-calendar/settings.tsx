// Greeting Calendar administration: "Calendar Settings" (order 19). Admin and Super
// Admin only, checked on the server. The form shows the saved values; saving runs
// through the database, which validates again and writes the admin audit record.
import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import type { Lang } from "@/lib/i18n/types";
import { loadCalendarSettingsFn, saveCalendarSettingsFn } from "@/lib/greeting-calendar/settings.functions";
import {
  RETENTION_MONTHS, SETTING_FLAGS, SETTING_NUMBERS, SETTING_NUMBER_KEYS, settingsConflict,
  type CalendarSettings, type CalendarSettingsView, type SettingFlag, type SettingNumber, type SettingsSaveCode,
} from "@/lib/greeting-calendar/settings-model";
import { Badge, Loaded, Shell, card, field, fmt, hint, useCal, useCalQuery, type Tr } from "./shared";

const CUSTOMER: SettingNumber[] = ["max_events", "message_max"];
const WORKER: SettingNumber[] = [
  "schedule_batch", "claim_batch", "send_concurrency", "run_budget_ms", "rate_per_minute", "max_attempts", "retry_base_seconds", "lease_seconds",
  "critical_delay_minutes",
];
const ALERTS: SettingNumber[] = ["alert_idle_minutes", "alert_delay_minutes", "alert_queue_size", "alert_failures"];
const heading = "text-sm font-semibold text-foreground";
const grid = "mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3";
type Note = { tone: "good" | "bad"; text: string } | null;

export function CalendarSettingsAdminPage() {
  const { t, lang } = useCal();
  const load = useServerFn(loadCalendarSettingsFn);
  const q = useCalQuery(["settings"], () => load());
  // Kept here so the message survives the form being refilled with the saved values.
  const [note, setNote] = useState<Note>(null);
  const forbidden = q.data && !q.data.ok && q.data.code === "forbidden";
  return (
    <Shell t={t} title={t("nav_settings")} intro={t("settings_intro")}>
      {forbidden ? <p role="alert" className={`${card} text-sm text-destructive`}>{t("settings_forbidden")}</p> : (
        <Loaded q={q} t={t}>
          {(view) => <SettingsForm key={view.version} view={view} t={t} lang={lang} note={note} setNote={setNote} />}
        </Loaded>
      )}
    </Shell>
  );
}

function SettingsForm({ view, t, lang, note, setNote }: { view: CalendarSettingsView; t: Tr; lang: Lang; note: Note; setNote: (note: Note) => void }) {
  const client = useQueryClient();
  const save = useServerFn(saveCalendarSettingsFn);
  const saved = view.settings;
  const [nums, setNums] = useState<Record<SettingNumber, string>>(
    () => Object.fromEntries(SETTING_NUMBER_KEYS.map((k) => [k, String(saved[k])])) as Record<SettingNumber, string>);
  const [flags, setFlags] = useState<Record<SettingFlag, boolean>>(
    () => ({ scheduler_enabled: saved.scheduler_enabled, delivery_enabled: saved.delivery_enabled, activations_enabled: saved.activations_enabled }));
  const [retention, setRetention] = useState(saved.history_retention_months === null ? "" : String(saved.history_retention_months));
  const [busy, setBusy] = useState(false);

  const whole = (value: string, min: number, max: number) => /^\d{1,9}$/.test(value) && Number(value) >= min && Number(value) <= max;
  const bad = (k: SettingNumber) => !whole(nums[k], SETTING_NUMBERS[k][0], SETTING_NUMBERS[k][1]);
  const retentionBad = retention !== "" && !whole(retention, RETENTION_MONTHS[0], RETENTION_MONTHS[1]);
  const invalid = SETTING_NUMBER_KEYS.some(bad) || retentionBad;
  const next: CalendarSettings | null = invalid ? null : {
    ...(Object.fromEntries(SETTING_NUMBER_KEYS.map((k) => [k, Number(nums[k])])) as Record<SettingNumber, number>),
    ...flags,
    history_retention_months: retention === "" ? null : Number(retention),
  };
  const conflict = next ? settingsConflict(next, view.providerReady) : null;
  const changed = next !== null && (SETTING_NUMBER_KEYS.some((k) => next[k] !== saved[k]) || SETTING_FLAGS.some((k) => next[k] !== saved[k])
    || next.history_retention_months !== saved.history_retention_months);

  const failure = (code: SettingsSaveCode, fieldName?: string) =>
    code === "invalid" && fieldName ? `${t("se_invalid")} ${t(`s_${fieldName}`)}` : t(`se_${code}`);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !next || conflict || !changed) return;
    setBusy(true);
    setNote(null);
    try {
      const result = await save({ data: { settings: next, version: view.version } });
      setNote(result.ok ? { tone: "good", text: t("set_saved") } : { tone: "bad", text: failure(result.code, result.field) });
    } catch {
      setNote({ tone: "bad", text: t("se_failed") });
    } finally {
      await client.invalidateQueries({ queryKey: ["greeting-calendar-admin"] });
      setBusy(false);
    }
  };

  const number = (k: SettingNumber) => (
    <label key={k} className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
      <span className="text-foreground">{t(`s_${k}`)}</span>
      <input type="number" inputMode="numeric" step={1} min={SETTING_NUMBERS[k][0]} max={SETTING_NUMBERS[k][1]} className={`${field} w-full`}
        value={nums[k]} disabled={busy} aria-invalid={bad(k)} onChange={(e) => setNums((prev) => ({ ...prev, [k]: e.target.value }))} />
      <span className={bad(k) ? "text-destructive" : undefined}>{t("set_range")}: {SETTING_NUMBERS[k][0]}–{SETTING_NUMBERS[k][1]}</span>
    </label>
  );
  const toggle = (k: SettingFlag, locked = false) => (
    <label key={k} className="flex items-start gap-2 text-sm text-foreground">
      <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={flags[k]} disabled={busy || locked}
        onChange={(e) => setFlags((prev) => ({ ...prev, [k]: e.target.checked }))} />
      <span className="min-w-0">
        <span className="block">{t(`s_${k}`)}</span>
        <span className={`${hint} block`}>{t(`s_${k}_hint`)}</span>
      </span>
    </label>
  );

  const requirements = [
    !view.providerReady ? t("req_provider") : null,
    !view.ackSecretReady ? t("req_secret") : null,
    view.lastRunAt === null ? t("req_schedule") : null,
  ].filter((r): r is string => r !== null);

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-4">
      <section className={card}>
        <h2 className={heading}>{t("set_status")}</h2>
        <div className="mt-2 flex flex-wrap gap-2">
          <Badge tone={saved.scheduler_enabled ? "good" : "muted"}>{t("s_scheduler_enabled")}: {t(saved.scheduler_enabled ? "on" : "off")}</Badge>
          <Badge tone={saved.delivery_enabled ? "good" : "muted"}>{t("s_delivery_enabled")}: {t(saved.delivery_enabled ? "on" : "off")}</Badge>
          <Badge tone={saved.activations_enabled ? "good" : "warn"}>{t(saved.activations_enabled ? "set_activations_open" : "set_activations_closed")}</Badge>
        </div>
        <p className={`${hint} mt-2`}>{t("set_updated")}: {fmt(view.updatedAt, lang)} · {t("set_last_run")}: {fmt(view.lastRunAt, lang) ?? t("never")}</p>
        {requirements.length > 0 && (
          <div className="mt-3">
            <p className="text-xs font-medium text-foreground">{t("req_title")}</p>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-muted-foreground">{requirements.map((r) => <li key={r}>{r}</li>)}</ul>
          </div>
        )}
      </section>

      <section className={card}>
        <h2 className={heading}>{t("set_customer")}</h2>
        <p className={`${hint} mt-1 max-w-3xl`}>{t("set_customer_note")}</p>
        <div className={grid}>
          {CUSTOMER.map(number)}
          <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
            <span className="text-foreground">{t("s_history_retention_months")}</span>
            <input type="number" inputMode="numeric" step={1} min={RETENTION_MONTHS[0]} max={RETENTION_MONTHS[1]} className={`${field} w-full`}
              value={retention} disabled={busy} aria-invalid={retentionBad} placeholder={t("set_keep_forever")} onChange={(e) => setRetention(e.target.value)} />
            <span className={retentionBad ? "text-destructive" : undefined}>{t("set_range")}: {RETENTION_MONTHS[0]}–{RETENTION_MONTHS[1]}. {t("s_retention_hint")}</span>
          </label>
        </div>
        <div className="mt-3">{toggle("activations_enabled")}</div>
        <p className={`${hint} mt-3`}>
          {t("set_cleanup")}: {view.lastCleanupAt ? `${fmt(view.lastCleanupAt, lang)} · ${t("set_cleanup_removed")}: ${view.lastCleanupRemoved}` : t("never")}
        </p>
      </section>

      <section className={card}>
        <h2 className={heading}>{t("set_scheduler")}</h2>
        <div className="mt-3 space-y-3">
          {toggle("scheduler_enabled")}
          {toggle("delivery_enabled", !view.providerReady && !flags.delivery_enabled)}
        </div>
        <div className={grid}>{WORKER.map(number)}</div>
        <p className={`${hint} mt-3 max-w-3xl`}>{t("set_capacity_note")}</p>
      </section>

      <section className={card}>
        <h2 className={heading}>{t("set_alerts")}</h2>
        <p className={`${hint} mt-1 max-w-3xl`}>{t("set_alerts_note")}</p>
        <div className={grid}>{ALERTS.map(number)}</div>
      </section>

      <div className={`${card} flex flex-wrap items-center gap-3`}>
        <button type="submit" disabled={busy || invalid || conflict !== null || !changed}
          className="h-9 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-40">{t("set_save")}</button>
        {invalid && <p role="alert" className="text-xs text-destructive">{t("se_range")}</p>}
        {conflict && <p role="alert" className="text-xs text-destructive">{t(`se_${conflict}`)}</p>}
        {note && !busy && <p role="status" className={`text-xs ${note.tone === "bad" ? "text-destructive" : "text-foreground"}`}>{note.text}</p>}
        <p className={`${hint} basis-full`}>{t("set_audit_note")}</p>
      </div>
    </form>
  );
}
