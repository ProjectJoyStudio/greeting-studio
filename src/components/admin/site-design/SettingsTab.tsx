// "Настройки": the master switch, where the design may appear, and (Super
// Admin only) who holds the one studio permission.
import { useCallback, useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { ShieldCheck } from "lucide-react";
import type { SiteDesignRights, SiteDesignSettings } from "@/lib/site-design/model";
import { loadSiteDesignGrants, saveSiteDesignSettingsFn, setSiteDesignGrantFn, type SiteDesignGrantRow } from "@/lib/site-design/site-design.functions";
import type { StudioPatch } from "./SiteDesignPage";
import { button, card, errorText, hint, primary, type T } from "./shared";

function Permissions({ t }: { t: T }) {
  const load = useServerFn(loadSiteDesignGrants);
  const change = useServerFn(setSiteDesignGrantFn);
  const [rows, setRows] = useState<SiteDesignGrantRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);

  const reload = useCallback(async () => {
    try {
      const result = await load();
      setRows(result.ok ? result.rows : null);
      setFailed(!result.ok);
    } catch {
      setRows(null);
      setFailed(true);
    }
  }, [load]);
  useEffect(() => { void reload(); }, [reload]);

  async function toggle(userId: string, grant: boolean) {
    setPending(true);
    let ok = false;
    try { ok = (await change({ data: { userId, grant } })).ok; } catch { ok = false; }
    // The ticks always show what is stored, never what was clicked.
    await reload();
    if (!ok) setFailed(true);
    setPending(false);
  }

  return (
    <section className={card}>
      <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground"><ShieldCheck className="h-4 w-4" /> {t("perm_title")}</h2>
      <p className={`${hint} mt-1`}>{t("perm_hint")}</p>
      {failed && <p role="alert" className="mt-2 text-xs text-destructive">{t("err_unavailable")}</p>}
      {rows && rows.length === 0 && <p className={`${hint} mt-2`}>{t("perm_none")}</p>}
      {rows && rows.length > 0 && (
        <ul className="mt-3 space-y-2">
          {rows.map((r) => (
            <li key={r.userId} className="rounded-lg border border-border/50 bg-background px-3 py-2">
              <p className="truncate text-xs font-medium text-foreground">{r.email ?? r.userId} · {t(`role_${r.role}`)}</p>
              <label className="mt-2 flex items-center gap-1.5 text-xs text-foreground">
                <input type="checkbox" checked={r.granted} disabled={pending} onChange={(e) => void toggle(r.userId, e.target.checked)} />
                {t("perm_name")}
              </label>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function SettingsTab({ t, settings, rights, onPatch }: { t: T; settings: SiteDesignSettings; rights: SiteDesignRights; onPatch: (patch: StudioPatch) => void }) {
  const save = useServerFn(saveSiteDesignSettingsFn);
  const [form, setForm] = useState(settings);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const tick = (key: "enabled" | "showHome" | "showInfo" | "showCabinet" | "animations", text: string, sub?: string) => (
    <label className="flex items-start gap-2 text-sm text-foreground">
      <input type="checkbox" className="mt-1" checked={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.checked })} />
      <span>{text}{sub && <span className={`${hint} block`}>{sub}</span>}</span>
    </label>
  );

  async function submit() {
    setBusy(true);
    setNote(null);
    try {
      const result = await save({ data: { enabled: form.enabled, showHome: form.showHome, showInfo: form.showInfo, showCabinet: form.showCabinet, animations: form.animations } });
      if (!result.ok) { setNote({ ok: false, text: errorText(t, result.code) }); return; }
      onPatch({ settings: result.settings });
      setForm(result.settings);
      setNote({ ok: true, text: t("saved") });
    } catch {
      setNote({ ok: false, text: t("err_unavailable") });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <section className={card}>
        <h2 className="text-sm font-semibold text-foreground">{t("set_title")}</h2>
        <div className="mt-3 space-y-3">
          {tick("enabled", t("set_enabled"), t("set_enabled_hint"))}
          <p className="pt-2 text-xs font-semibold text-foreground">{t("set_where")}</p>
          {tick("showHome", t("set_home"))}
          {tick("showInfo", t("set_info"))}
          {tick("showCabinet", t("set_cabinet"))}
          <p className={hint}>{t("set_never")}</p>
          {tick("animations", t("set_animations"), t("set_animations_hint"))}
        </div>
        <button type="button" className={`${primary} mt-4`} disabled={busy} onClick={() => void submit()}>{t("save")}</button>
        {note && <p role={note.ok ? "status" : "alert"} className={`mt-2 text-xs ${note.ok ? "text-foreground" : "text-destructive"}`}>{note.text}</p>}
      </section>

      <section className={card}>
        <h2 className="text-sm font-semibold text-foreground">{t("set_generator_title")}</h2>
        <p className={`${hint} mt-1`}>{t("set_generator_hint")}</p>
        <Link to="/admin/generators" className={`${button} mt-3`}>{t("gen_open_generators")}</Link>
      </section>

      {rights.superAdmin && <Permissions t={t} />}
    </div>
  );
}
