// Compact archive of the Generators page: still-usable models that were put
// away (with Restore) and, for a Super Admin, removal of a model the provider
// discontinued for good.

import { Archive, RotateCcw, Trash2 } from "lucide-react";

import type { Lang } from "@/lib/i18n/types";
import type { ListedGenerator } from "@/lib/admin/generators/custom";
import type { GeneratorControlSettings } from "@/lib/admin/generators/settings";
import { gp } from "./generators-pool-i18n";

export type DiscontinuationMap = Record<string, { status: "deprecated" | "retired"; note: string | null }>;

const btn =
  "inline-flex items-center gap-1 rounded-md border border-border/60 bg-background px-2 py-1 text-[11px] font-medium text-foreground hover:bg-muted/50 disabled:opacity-40";

export function GeneratorArchiveSection(props: {
  lang: Lang;
  persisted: GeneratorControlSettings;
  engines: ListedGenerator[];
  discontinued: DiscontinuationMap;
  /** May archive and restore. */
  canArchive: boolean;
  /** May remove a discontinued model for good. */
  canRemove: boolean;
  locked: boolean;
  onRestore: (key: string) => void;
  onRemove: (key: string) => void;
}) {
  const { lang, persisted, engines, discontinued, canArchive, canRemove, locked } = props;
  const t = (key: string) => gp(lang, key);
  const name = (gen: ListedGenerator) =>
    `${gen.custom?.displayName ? `${gen.custom.displayName} · ` : ""}${gen.provider} · ${gen.model}${gen.quality ? ` · ${gen.quality}` : ""}`;
  const archived = engines.filter((gen) => persisted.generators[gen.key]?.archived && !persisted.generators[gen.key]?.removed);
  const removed = engines.filter((gen) => persisted.generators[gen.key]?.removed);

  return (
    <section className="mt-4 border-t border-border/60 pt-3">
      <h5 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
        <Archive className="h-3.5 w-3.5" />
        {t("ga_title")}
      </h5>
      <p className="mt-1 text-[10px] text-muted-foreground">{t("ga_hint")}</p>
      {archived.length === 0 ? (
        <p className="mt-2 text-xs text-muted-foreground">{t("ga_empty")}</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {archived.map((gen) => {
            const notice = discontinued[gen.key];
            return (
              <li key={gen.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 rounded-lg border border-border/50 bg-background px-3 py-2">
                <div className="min-w-0">
                  <p className="break-words text-xs font-medium text-foreground">{name(gen)}</p>
                  <p className="text-[10px] text-muted-foreground">
                    {notice ? `${t(notice.status === "retired" ? "ga_status_retired" : "ga_status_deprecated")}${notice.note ? ` — ${notice.note}` : ""}` : t("ga_status_none")}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap justify-end gap-1">
                  <button type="button" className={btn} disabled={locked || !canArchive} onClick={() => props.onRestore(gen.key)}>
                    <RotateCcw className="h-3 w-3" />
                    {t("ga_restore")}
                  </button>
                  <button type="button" className={btn} disabled={locked || !canRemove} onClick={() => props.onRemove(gen.key)}>
                    <Trash2 className="h-3 w-3" />
                    {t("ga_remove")}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {removed.length > 0 && (
        <div className="mt-3">
          <p className="text-[11px] font-medium text-muted-foreground">{t("ga_removed_title")}</p>
          <ul className="mt-1 space-y-1">
            {removed.map((gen) => (
              <li key={gen.key} className="break-words text-[11px] text-muted-foreground">
                {name(gen)}{persisted.generators[gen.key]?.removedNote ? ` — ${persisted.generators[gen.key]?.removedNote}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
      {(!canArchive || !canRemove) && <p className="mt-2 text-[10px] text-muted-foreground">{t("gr_super_only")}</p>}
    </section>
  );
}
