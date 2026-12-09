// One generation function's generators as the familiar dropdown rows: the
// primary generator, then any number of reserve generators, each with its own
// "participates in load distribution" checkbox, order controls and capacity.

import { useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";

import type { Lang } from "@/lib/i18n/types";
import type { ListedGenerator } from "@/lib/admin/generators/custom";
import type { GeneratorFunctionDef } from "@/lib/admin/generators/registry";
import {
  generatorIdentity,
  maxReserve,
  usableCapacity,
  type FunctionSettings,
  type GeneratorControlSettings,
  type GeneratorEntrySettings,
} from "@/lib/admin/generators/settings";
import { holds, type GeneratorRights } from "@/lib/admin/generators/permissions";
import { gp } from "./generators-pool-i18n";

export interface GeneratorOccupancyView {
  busy: Record<string, "paused" | "full" | "provider_full">;
  active: Record<string, number>;
  waiting: Record<string, number>;
}

const btn =
  "inline-flex items-center gap-1 rounded-md border border-border/60 bg-background px-2 py-1 text-[11px] font-medium text-foreground hover:bg-muted/50 disabled:opacity-40";
const selectCls =
  "w-full min-w-0 rounded-md border border-border/60 bg-background px-2 py-1.5 text-xs outline-hidden focus:border-primary/60 disabled:opacity-60";
const numCls = "w-16 rounded-md border border-border/60 bg-background px-2 py-1 text-xs disabled:opacity-60";
const labelCls = "text-[11px] font-medium uppercase tracking-wide text-muted-foreground";
const chip = "rounded-full border px-2 py-0.5 text-[10px] font-semibold";

export function GeneratorPoolRows(props: {
  lang: Lang;
  fn: GeneratorFunctionDef;
  config: FunctionSettings;
  /** Settings as edited on the page. */
  settings: GeneratorControlSettings;
  /** Last saved settings — on/off state is shown from these only. */
  persisted: GeneratorControlSettings;
  engines: ListedGenerator[];
  /** The site's own occupancy records; null when they could not be read. */
  occupancy: GeneratorOccupancyView | null;
  /** The signed-in administrator's own generator permissions. */
  rights: GeneratorRights;
  locked: boolean;
  onPatch: (patch: Partial<FunctionSettings>) => void;
  onCapacity: (key: string, patch: Pick<GeneratorEntrySettings, "parallel" | "reserve">) => void;
}) {
  const { lang, fn, config, settings, persisted, engines, occupancy, rights, locked } = props;
  const t = (key: string) => gp(lang, key);
  const [adding, setAdding] = useState(false);
  const [spareWarning, setSpareWarning] = useState<string | null>(null);
  const offPrimary = locked || !holds(rights, "generator_primary");
  const offReserves = locked || !holds(rights, "generator_reserves");
  const offParticipation = locked || !holds(rights, "generator_participation");
  const offCapacity = locked || !holds(rights, "generator_capacity");
  const limited = offPrimary || offReserves || offParticipation || offCapacity;

  const engine = (key: string | null) => (key ? engines.find((e) => e.key === key) : undefined);
  const identity = (key: string) => {
    const gen = engine(key);
    return gen ? generatorIdentity(gen) : key;
  };
  const label = (key: string) => {
    const gen = engine(key);
    if (!gen) return key;
    const name = gen.custom?.displayName ? `${gen.custom.displayName} · ` : "";
    return `${name}${gen.provider} · ${gen.model}${gen.quality ? ` · ${gen.quality}` : ""}`;
  };
  /** Registered, runnable and not put away: what a dropdown may offer. */
  const offered = fn.candidates.filter((c) => {
    const entry = settings.generators[c.key];
    return entry && !entry.archived && !entry.removed;
  });
  const assigned = [...(config.primary ? [config.primary] : []), ...config.additional];

  function options(current: string | null) {
    const others = assigned.filter((k) => k !== current);
    const list = current && !offered.some((c) => c.key === current) ? [{ key: current }, ...offered] : offered;
    return list.map((c) => {
      const taken = others.includes(c.key) || others.some((k) => identity(k) === identity(c.key));
      return (
        <option key={c.key} value={c.key} disabled={taken && c.key !== current}>
          {label(c.key)}{taken && c.key !== current ? ` — ${t("gr_taken")}` : ""}
        </option>
      );
    });
  }

  function setPrimary(key: string) {
    const next = key || null;
    props.onPatch({
      primary: next,
      ...(next && config.backup === next ? { backup: null } : {}),
    });
  }

  function setReserve(index: number, key: string) {
    if (!key) return;
    const previous = config.additional[index];
    const additional = [...config.additional];
    additional[index] = key;
    // Another model is a new assignment: it starts without the tick.
    props.onPatch({ additional, participating: config.participating.filter((k) => k !== previous && k !== key) });
  }

  function addReserve(key: string) {
    if (!key) return;
    props.onPatch({ additional: [...config.additional, key] });
    setAdding(false);
  }

  function removeReserve(index: number) {
    const key = config.additional[index];
    props.onPatch({
      additional: config.additional.filter((_, i) => i !== index),
      participating: config.participating.filter((k) => k !== key),
    });
  }

  function move(index: number, by: -1 | 1) {
    const additional = [...config.additional];
    const a = additional[index];
    const b = additional[index + by];
    if (a === undefined || b === undefined) return;
    additional[index] = b;
    additional[index + by] = a;
    props.onPatch({ additional });
  }

  function participate(key: string, on: boolean) {
    props.onPatch({
      participating: on
        ? [...config.participating.filter((k) => k !== key), key]
        : config.participating.filter((k) => k !== key),
    });
  }

  function capacity(key: string) {
    const entry = settings.generators[key];
    if (!entry) return null;
    const usable = usableCapacity(entry);
    const active = occupancy?.active[key];
    const waiting = occupancy?.waiting[key] ?? 0;
    return (
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px] text-muted-foreground">
        <label className="inline-flex items-center gap-1.5">
          {t("gr_max")}
          <select
            className="rounded-md border border-border/60 bg-background px-2 py-1 text-xs disabled:opacity-60"
            value={entry.parallel === "auto" ? "auto" : "manual"}
            disabled={offCapacity}
            onChange={(e) => props.onCapacity(key, e.target.value === "auto" ? { parallel: "auto", reserve: 0 } : { parallel: 1, reserve: 0 })}
          >
            <option value="auto">{t("gr_no_limit")}</option>
            <option value="manual">{t("gr_set_limit")}</option>
          </select>
          {entry.parallel !== "auto" && (
            <input
              type="number" min={1} max={500} className={numCls} value={entry.parallel} disabled={offCapacity}
              aria-label={`${label(key)}: ${t("gr_max")}`}
              onChange={(e) => {
                const parallel = Math.max(1, Math.min(500, Math.round(Number(e.target.value)) || 1));
                props.onCapacity(key, { parallel, reserve: Math.min(entry.reserve, maxReserve(parallel)) });
              }}
            />
          )}
        </label>
        {entry.parallel !== "auto" && (
          <label className="inline-flex items-center gap-1.5">
            {t("gr_spare")}
            <input
              type="number" min={0} max={maxReserve(entry.parallel)} className={numCls} value={entry.reserve} disabled={offCapacity}
              aria-label={`${label(key)}: ${t("gr_spare")}`}
              onChange={(e) => {
                const wanted = Math.max(0, Math.round(Number(e.target.value)) || 0);
                const limit = maxReserve(entry.parallel);
                setSpareWarning(wanted > limit ? key : null);
                props.onCapacity(key, { parallel: entry.parallel, reserve: Math.min(wanted, limit) });
              }}
            />
          </label>
        )}
        {usable !== null && <span>{t("gr_usable")}: <b className="text-foreground">{usable}</b></span>}
        {active !== undefined && <span>{t("gr_occupied")}: <b className="text-foreground">{active}</b></span>}
        {waiting > 0 && <span>{t("gr_waiting")}: <b className="text-foreground">{waiting}</b></span>}
        {spareWarning === key && <span role="alert" className="basis-full text-amber-700">{t("gr_spare_invalid")}</span>}
      </div>
    );
  }

  function state(key: string) {
    const enabled = persisted.generators[key]?.enabled === true;
    const reason = enabled ? occupancy?.busy[key] : undefined;
    if (enabled && !reason) return null;
    return (
      <span className={`${chip} ${enabled ? "border-amber-200 bg-amber-50 text-amber-800" : "border-border/60 bg-muted/50 text-muted-foreground"}`}>
        {!enabled ? t("gr_off_global") : reason === "paused" ? t("gp_paused") : t("gp_full")}
      </span>
    );
  }

  const free = offered.filter((c) => !assigned.includes(c.key) && !assigned.some((k) => identity(k) === identity(c.key)));

  return (
    <div className="space-y-3">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={labelCls}>{t("gp_primary")}</span>
          {config.primary && state(config.primary)}
        </div>
        <select className={`${selectCls} mt-1`} value={config.primary ?? ""} disabled={offPrimary}
          aria-label={t("gp_primary")} onChange={(e) => setPrimary(e.target.value)}>
          <option value="">{t("gp_none")}</option>
          {options(config.primary)}
        </select>
        {config.primary && capacity(config.primary)}
      </div>

      {config.additional.map((key, index) => {
        const ticked = config.participating.includes(key);
        return (
          <div key={key} className="rounded-lg border border-border/50 bg-background/70 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className={labelCls}>{t("gr_reserve")} {index + 1}</span>
              {state(key)}
            </div>
            <div className="mt-1 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
              <select className={selectCls} value={key} disabled={offReserves}
                aria-label={`${t("gr_reserve")} ${index + 1}`} onChange={(e) => setReserve(index, e.target.value)}>
                {options(key)}
              </select>
              <div className="flex shrink-0 items-center gap-1">
                <button type="button" className={btn} aria-label={t("gp_up")} title={t("gp_up")}
                  disabled={offReserves || index === 0} onClick={() => move(index, -1)}>
                  <ArrowUp className="h-3 w-3" />
                </button>
                <button type="button" className={btn} aria-label={t("gp_down")} title={t("gp_down")}
                  disabled={offReserves || index === config.additional.length - 1} onClick={() => move(index, 1)}>
                  <ArrowDown className="h-3 w-3" />
                </button>
                <button type="button" className={btn} aria-label={t("gp_remove")} title={t("gp_remove")}
                  disabled={offReserves} onClick={() => removeReserve(index)}>
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            </div>
            <label className={`mt-2 inline-flex items-center gap-1.5 text-xs text-foreground ${offParticipation ? "opacity-60" : ""}`}>
              <input type="checkbox" className="h-3.5 w-3.5" checked={ticked} disabled={offParticipation}
                onChange={(e) => participate(key, e.target.checked)} />
              {t("gr_participates")}
            </label>
            {capacity(key)}
          </div>
        );
      })}

      {adding && (
        <div className="rounded-lg border border-primary/40 bg-primary/5 p-3">
          <span className={labelCls}>{t("gr_reserve")} {config.additional.length + 1}</span>
          <select className={`${selectCls} mt-1`} value="" autoFocus
            aria-label={`${t("gr_reserve")} ${config.additional.length + 1}`} onChange={(e) => addReserve(e.target.value)}>
            <option value="">{t("gr_pick")}</option>
            {free.map((c) => <option key={c.key} value={c.key}>{label(c.key)}</option>)}
          </select>
          <p className="mt-1 text-[10px] text-muted-foreground">{t("gp_missing_model")}</p>
          <button type="button" className={`${btn} mt-2`} onClick={() => setAdding(false)}>{t("gp_cancel")}</button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={btn} disabled={offReserves || adding} onClick={() => setAdding(true)}>
          <Plus className="h-3 w-3" />
          {t("gr_add")}
        </button>
        {limited && !locked && <span className="text-[10px] text-muted-foreground">{t("gr_super_only")}</span>}
      </div>

      {config.additional.length > 0 && (
        <p className="text-[10px] text-muted-foreground">{t("gr_participates_hint")} {t("gr_how")}</p>
      )}
      <p className="text-[10px] text-muted-foreground">{t("gr_capacity_hint")}</p>
    </div>
  );
}
