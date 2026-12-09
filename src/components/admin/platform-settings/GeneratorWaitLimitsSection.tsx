// Super Admin only: how long a request of each generation function may wait
// for a free generator before it is sent. The server refuses anyone else and
// records every change; the fields always show what is stored.

import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Hourglass } from "lucide-react";

import type { Lang } from "@/lib/i18n/types";
import { loadQueueWaitLimits, saveQueueWaitLimit } from "@/lib/admin/generators/generators.functions";
import { ALL_FUNCTIONS } from "@/lib/admin/generators/registry";
import { MAX_WAIT_SECONDS, MIN_WAIT_SECONDS, type WaitLimitRow } from "@/lib/generation-queue/wait-limits";
import { gp } from "./generators-pool-i18n";

const toHours = (seconds: number) => String(Math.round((seconds / 3600) * 100) / 100);

export function GeneratorWaitLimitsSection({ lang, label }: { lang: Lang; label: (key: string) => string }) {
  const t = (key: string) => gp(lang, key);
  const load = useServerFn(loadQueueWaitLimits);
  const save = useServerFn(saveQueueWaitLimit);
  const [rows, setRows] = useState<WaitLimitRow[] | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState<string | null>(null);

  function show(result: { ok: boolean; rows: WaitLimitRow[] }) {
    setFailed(!result.ok);
    if (!result.ok) return;
    setRows(result.rows);
    setDrafts(Object.fromEntries(result.rows.map((r) => [r.functionId, toHours(r.seconds)])));
  }

  useEffect(() => {
    load().then(show, () => setFailed(true));
  }, []);

  const secondsOf = (functionId: string): number | null => {
    const hours = Number((drafts[functionId] ?? "").replace(",", "."));
    const seconds = Math.round(hours * 3600);
    return Number.isFinite(hours) && seconds >= MIN_WAIT_SECONDS && seconds <= MAX_WAIT_SECONDS ? seconds : null;
  };

  async function store(functionId: string) {
    const seconds = secondsOf(functionId);
    if (seconds === null) return;
    setPending(functionId);
    try {
      show(await save({ data: { functionId, seconds } }));
    } catch {
      setFailed(true);
    } finally {
      setPending(null);
    }
  }

  const titleOf = (functionId: string) => {
    const fn = ALL_FUNCTIONS.find((f) => f.id === functionId);
    return fn ? label(fn.titleKey) : functionId;
  };

  return (
    <section className="rounded-2xl border border-border/60 bg-card/80 p-5 shadow-sm">
      <h4 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
        <Hourglass className="h-4 w-4" />
        {t("wl_title")}
      </h4>
      <p className="mt-1 text-xs text-muted-foreground">{t("wl_hint")} {t("wl_range")}</p>
      {failed && <p role="alert" className="mt-2 text-xs text-destructive">{t("wl_unavailable")}</p>}
      {rows && (
        <ul className="mt-3 space-y-2">
          {rows.map((row) => {
            const seconds = secondsOf(row.functionId);
            const changed = seconds !== null && seconds !== row.seconds;
            return (
              <li key={row.functionId} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-lg border border-border/50 bg-background px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-xs font-medium text-foreground">{titleOf(row.functionId)}</p>
                  <p className="truncate text-[11px] text-muted-foreground">
                    {row.functionId}{row.futureOnly ? ` · ${t("wl_future")}` : ""}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <input
                    type="text" inputMode="decimal"
                    aria-label={`${titleOf(row.functionId)} — ${t("wl_hours")}`}
                    aria-invalid={seconds === null}
                    className="h-8 w-16 rounded-md border border-input bg-background px-2 text-right text-xs aria-[invalid=true]:border-destructive"
                    value={drafts[row.functionId] ?? ""}
                    disabled={pending !== null}
                    onChange={(e) => setDrafts((d) => ({ ...d, [row.functionId]: e.target.value }))}
                  />
                  <span className="text-xs text-muted-foreground">{t("wl_hours")}</span>
                  <button
                    type="button"
                    className="h-8 rounded-md border border-border px-2.5 text-xs font-medium text-foreground disabled:opacity-40"
                    disabled={!changed || pending !== null}
                    onClick={() => void store(row.functionId)}
                  >
                    {t("wl_save")}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
