// Admin → Website design. Every button calls a server function that authorizes
// the caller again; this page only reflects stored values.
import { useCallback, useEffect, useState } from "react";
import { getRouteApi } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useI18n } from "@/lib/i18n";
import type { DesignAsset, LibraryDecoration, SiteDesignRights, SiteDesignSettings, SiteTheme } from "@/lib/site-design/model";
import { loadStudio } from "@/lib/site-design/site-design.functions";
import { GeneratorTab } from "./GeneratorTab";
import { LibraryTab } from "./LibraryTab";
import { ScheduleTab } from "./ScheduleTab";
import { SettingsTab } from "./SettingsTab";
import { ThemesTab } from "./ThemesTab";
import { sd } from "./i18n";
import { hint, type T } from "./shared";

const route = getRouteApi("/admin/site-design");
const TABS = ["themes", "library", "generator", "schedule", "settings"] as const;
type Tab = (typeof TABS)[number];

interface Studio {
  rights: SiteDesignRights;
  settings: SiteDesignSettings;
  themes: SiteTheme[];
  live: { id: string; via: "schedule" | "manual" } | null;
  library: LibraryDecoration[];
  backgrounds: DesignAsset[];
}
/** What a server answer may refresh; each tab hands back only what its action returned. */
export type StudioPatch = Partial<Omit<Studio, "rights">>;

export function SiteDesignPage() {
  const { lang } = useI18n();
  const t: T = (key) => sd(lang, key);
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const tab: Tab = TABS.find((x) => x === search.tab) ?? "themes";
  const load = useServerFn(loadStudio);
  const [view, setView] = useState<{ kind: "loading" } | { kind: "forbidden" } | { kind: "failed" } | ({ kind: "ready" } & Studio)>({ kind: "loading" });

  const reload = useCallback(async () => {
    try {
      const result = await load();
      if (result.ok) setView({ kind: "ready", rights: result.rights, settings: result.settings, themes: result.themes, live: result.live, library: result.library, backgrounds: result.backgrounds });
      else setView({ kind: result.code === "forbidden" ? "forbidden" : "failed" });
    } catch {
      setView({ kind: "failed" });
    }
  }, [load]);
  useEffect(() => { void reload(); }, [reload]);

  const patch = useCallback((next: StudioPatch) => setView((current) => (current.kind === "ready" ? { ...current, ...next } : current)), []);
  const setLibrary = useCallback((library: LibraryDecoration[]) => patch({ library }), [patch]);

  return (
    <div className="mx-auto max-w-6xl">
      <h1 className="font-display text-2xl font-semibold text-foreground">{t("title")}</h1>
      <p className={`${hint} mt-1 max-w-3xl`}>{t("intro")}</p>

      {view.kind === "loading" && <p className={`${hint} mt-6`}>{t("loading")}</p>}
      {view.kind === "forbidden" && <p role="alert" className="mt-6 text-sm text-destructive">{t("forbidden")}</p>}
      {view.kind === "failed" && <p role="alert" className="mt-6 text-sm text-destructive">{t("err_unavailable")}</p>}

      {view.kind === "ready" && (
        <>
          <div role="tablist" aria-label={t("title")} className="mt-5 flex gap-1 overflow-x-auto border-b border-border/60">
            {TABS.map((key) => (
              <button
                key={key} type="button" role="tab" aria-selected={tab === key}
                onClick={() => void navigate({ search: key === "themes" ? {} : { tab: key } })}
                className={`shrink-0 whitespace-nowrap border-b-2 px-3 py-2 text-sm transition ${tab === key ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
              >
                {t(`tab_${key}`)}
              </button>
            ))}
          </div>
          <div className="mt-5">
            {tab === "themes" && <ThemesTab t={t} themes={view.themes} settings={view.settings} live={view.live} library={view.library} backgrounds={view.backgrounds} onPatch={patch} />}
            {tab === "library" && <LibraryTab t={t} library={view.library} onLibrary={setLibrary} />}
            {tab === "generator" && <GeneratorTab t={t} onPatch={patch} onLibrary={setLibrary} />}
            {tab === "schedule" && <ScheduleTab t={t} themes={view.themes} enabled={view.settings.enabled} onPatch={patch} />}
            {tab === "settings" && <SettingsTab t={t} settings={view.settings} rights={view.rights} onPatch={patch} />}
          </div>
        </>
      )}
    </div>
  );
}
