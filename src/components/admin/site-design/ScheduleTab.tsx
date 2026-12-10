// "Расписание": when a theme is shown by itself. The periods are only stored;
// the site works out what is due each time a page is opened.
import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { isoToZonedLocal, zonedLocalToIso } from "@/lib/announcement-ticker/model";
import { scheduleWindowAt, type SiteTheme } from "@/lib/site-design/model";
import { saveThemeScheduleFn, themeActionFn } from "@/lib/site-design/site-design.functions";
import type { StudioPatch } from "./SiteDesignPage";
import { badge, button, card, errorText, field, hint, label, primary, type T } from "./shared";

const ZONES = ["UTC", "Europe/Warsaw", "Europe/Kyiv", "Europe/Berlin", "Europe/Paris", "Europe/London", "Europe/Moscow", "America/New_York"];
function zones(current: string | null): string[] {
  let own = "UTC";
  try { own = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { own = "UTC"; }
  return [...new Set([...(current ? [current] : []), own, ...ZONES])];
}

function Row({ t, theme, onPatch }: { t: T; theme: SiteTheme; onPatch: (patch: StudioPatch) => void }) {
  const save = useServerFn(saveThemeScheduleFn);
  const act = useServerFn(themeActionFn);
  const s = theme.schedule;
  const [zone, setZone] = useState(() => s.timezone ?? zones(null)[0] ?? "UTC");
  const [enabled, setEnabled] = useState(s.enabled);
  const [start, setStart] = useState(() => (s.startsAt && s.timezone ? isoToZonedLocal(s.startsAt, s.timezone) : ""));
  const [end, setEnd] = useState(() => (s.endsAt && s.timezone ? isoToZonedLocal(s.endsAt, s.timezone) : ""));
  const [recurrence, setRecurrence] = useState<"none" | "yearly">(s.recurrence);
  const [priority, setPriority] = useState(s.priority);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const due = scheduleWindowAt(s, Date.now()) !== null;

  async function submit() {
    const startsAt = start ? zonedLocalToIso(start, zone) : null;
    const endsAt = end ? zonedLocalToIso(end, zone) : null;
    if ((start && !startsAt) || (end && !endsAt) || (enabled && !startsAt)) { setNote({ ok: false, text: t("err_schedule_invalid") }); return; }
    setBusy(true);
    setNote(null);
    try {
      const result = await save({ data: { id: theme.id, enabled, startsAt, endsAt, timezone: startsAt ? zone : null, recurrence, priority } });
      if (!result.ok) { setNote({ ok: false, text: errorText(t, result.code) }); return; }
      onPatch({ themes: result.themes, settings: result.settings, live: result.live });
      setNote({ ok: true, text: t("saved") });
    } catch {
      setNote({ ok: false, text: t("err_unavailable") });
    } finally {
      setBusy(false);
    }
  }
  async function applyChanges() {
    setBusy(true);
    setNote(null);
    try {
      const result = await act({ data: { id: theme.id, action: "apply_changes" } });
      if (!result.ok) { setNote({ ok: false, text: errorText(t, result.code) }); return; }
      onPatch({ themes: result.themes, settings: result.settings, live: result.live });
      setNote({ ok: true, text: t("sc_applied") });
    } catch {
      setNote({ ok: false, text: t("err_unavailable") });
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="rounded-xl border border-border/60 bg-background p-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 truncate text-sm font-medium text-foreground">{theme.name}</p>
        {s.enabled && <span className={badge}>{t(due ? "sc_due" : "sc_waiting")}</span>}
        {!theme.published && <span className={badge}>{t("th_badge_draft")}</span>}
        {theme.pendingChanges && <span className={badge}>{t("th_pending")}</span>}
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <label className={label}>{t("sc_start")}
          <input type="datetime-local" className={`${field} mt-1`} value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label className={label}>{t("sc_end")}
          <input type="datetime-local" className={`${field} mt-1`} value={end} onChange={(e) => setEnd(e.target.value)} />
        </label>
        <label className={label}>{t("sc_zone")}
          <select className={`${field} mt-1`} value={zone} onChange={(e) => setZone(e.target.value)}>
            {zones(s.timezone).map((z) => <option key={z} value={z}>{z}</option>)}
          </select>
        </label>
        <label className={label}>{t("sc_repeat")}
          <select className={`${field} mt-1`} value={recurrence} onChange={(e) => setRecurrence(e.target.value === "yearly" ? "yearly" : "none")}>
            <option value="none">{t("sc_repeat_none")}</option>
            <option value="yearly">{t("sc_repeat_yearly")}</option>
          </select>
        </label>
        <label className={label}>{t("sc_priority")}
          <input type="number" min={0} max={100} className={`${field} mt-1`} value={priority} onChange={(e) => setPriority(Math.min(100, Math.max(0, Math.round(Number(e.target.value) || 0))))} />
        </label>
      </div>
      <label className="mt-3 flex items-center gap-1.5 text-xs text-foreground">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> {t("sc_enabled")}
      </label>
      {enabled && !theme.published && <p className={`${hint} mt-1`}>{t("sc_freeze_note")}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={primary} disabled={busy} onClick={() => void submit()}>{t("sc_save")}</button>
        {theme.published && theme.pendingChanges && <button type="button" className={button} disabled={busy} onClick={() => void applyChanges()}>{t("sc_apply")}</button>}
      </div>
      {note && <p role={note.ok ? "status" : "alert"} className={`mt-2 text-xs ${note.ok ? "text-foreground" : "text-destructive"}`}>{note.text}</p>}
    </li>
  );
}

export function ScheduleTab({ t, themes, enabled, onPatch }: { t: T; themes: SiteTheme[]; enabled: boolean; onPatch: (patch: StudioPatch) => void }) {
  return (
    <section className={card}>
      <h2 className="text-sm font-semibold text-foreground">{t("sc_title")}</h2>
      <p className={`${hint} mt-1`}>{t("sc_hint")}</p>
      <p className={`${hint} mt-1`}>{t("sc_conflict")}</p>
      {!enabled && <p className="mt-2 text-xs font-medium text-foreground">{t("sc_display_off")}</p>}
      {themes.length === 0 && <p className={`${hint} mt-3`}>{t("th_empty")}</p>}
      <ul className="mt-4 space-y-3">
        {themes.map((theme) => <Row key={theme.id} t={t} theme={theme} onPatch={onPatch} />)}
      </ul>
    </section>
  );
}
