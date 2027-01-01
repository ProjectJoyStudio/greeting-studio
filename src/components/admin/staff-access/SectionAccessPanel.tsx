import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { ShieldCheck } from "lucide-react";

import { useI18n } from "@/lib/i18n";
import type { Lang } from "@/lib/i18n/types";
import { gi } from "@/components/admin/generator-incidents/i18n";
import { EDITOR_SECTIONS, type EditorSection, type SectionGrantRow } from "@/lib/admin/sections";
import { loadSectionGrants, setSectionGrantState } from "@/lib/admin/sections.functions";
import { sa } from "./i18n";

// Each section is named exactly as in the administration menu.
const MENU_KEY: Record<Exclude<EditorSection, "generator_incidents">, string> = {
  catalog: "admin_nav_catalog",
  homepage_hero: "admin_nav_hero_showcase",
  studio_promos: "spw_admin_title",
  memory_book: "mb_admin_title",
  user_drafts: "ud_title",
  deleted_cards: "dc_title",
  activity_log: "al_title",
  voice_settings: "admin_nav_voice_settings",
  music: "mus_admin_title",
  notifications: "admin_nav_notifications",
};

/** Super Admin only: which sections each Editor may open. Each tick is one recorded grant or revocation. */
export function SectionAccessPanel() {
  const { t, lang } = useI18n();
  const load = useServerFn(loadSectionGrants);
  const change = useServerFn(setSectionGrantState);
  const [rows, setRows] = useState<SectionGrantRow[] | null>(null);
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
  useEffect(() => {
    void reload();
  }, [reload]);

  async function toggle(userId: string, section: EditorSection, grant: boolean) {
    setPending(true);
    let ok = false;
    try {
      ok = (await change({ data: { userId, section, grant } })).ok;
    } catch {
      ok = false;
    }
    // The ticks always show what is stored, never what was clicked.
    await reload();
    if (!ok) setFailed(true);
    setPending(false);
  }

  const name = (section: EditorSection) =>
    section === "generator_incidents" ? gi(lang as Lang, "title") : t(MENU_KEY[section]);

  return (
    <section className="rounded-2xl border border-border/60 bg-card p-5">
      <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
        <ShieldCheck className="h-4 w-4" aria-hidden /> {sa(lang, "title")}
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">{sa(lang, "hint")}</p>
      {failed && <p role="alert" className="mt-2 text-xs text-destructive">{sa(lang, "unavailable")}</p>}
      {!rows && !failed && <p role="status" className="mt-2 text-xs text-muted-foreground">{sa(lang, "loading")}</p>}
      {rows && rows.length === 0 && <p className="mt-2 text-xs text-muted-foreground">{sa(lang, "none")}</p>}
      {rows && rows.length > 0 && (
        <ul className="mt-3 space-y-2">
          {rows.map((r) => (
            <li key={r.userId} className="rounded-lg border border-border/50 bg-background px-3 py-2">
              <p className="truncate text-xs font-medium text-foreground">{r.email ?? r.userId}</p>
              <div className="mt-2 grid gap-x-4 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-3">
                {EDITOR_SECTIONS.map((section) => (
                  <label key={section} className="flex min-w-0 items-center gap-1.5 text-xs text-foreground">
                    <input
                      type="checkbox"
                      className="shrink-0"
                      checked={r.sections.includes(section)}
                      disabled={pending}
                      onChange={(e) => void toggle(r.userId, section, e.target.checked)}
                    />
                    <span className="min-w-0 truncate">{name(section)}</span>
                  </label>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
