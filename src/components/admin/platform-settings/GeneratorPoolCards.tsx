// One generation function's generators as cards: the primary one followed by
// any number of additional ones in priority order, with Replace / Add.

import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Plus, Repeat, Trash2 } from "lucide-react";

import type { Lang } from "@/lib/i18n/types";
import type { ListedGenerator } from "@/lib/admin/generators/custom";
import type { GeneratorFunctionDef } from "@/lib/admin/generators/registry";
import {
  generatorIdentity,
  type FunctionSettings,
  type GeneratorControlSettings,
} from "@/lib/admin/generators/settings";
import { gp } from "./generators-pool-i18n";

export type BusyMap = Record<string, "paused" | "full" | "provider_full">;

type Target = "primary" | number;
type Picker = { mode: "add" | "replace"; target: Target; key: string };

const btn =
  "inline-flex items-center gap-1 rounded-md border border-border/60 bg-background px-2 py-1 text-[11px] font-medium text-foreground hover:bg-muted/50 disabled:opacity-40";
const chip = "rounded-full border px-2 py-0.5 text-[10px] font-semibold";

export function GeneratorPoolCards(props: {
  lang: Lang;
  fn: GeneratorFunctionDef;
  config: FunctionSettings;
  /** Last saved settings — the on/off state is shown from these only. */
  persisted: GeneratorControlSettings;
  engines: ListedGenerator[];
  busy: BusyMap | null;
  /** Super Admin: may change the additional generators. */
  canManage: boolean;
  locked: boolean;
  /** A model that was just registered for this function. */
  presetKey: string | null;
  onPresetDone: () => void;
  onPatch: (patch: Partial<FunctionSettings>) => void;
  onToggle: (key: string, enabled: boolean) => void;
}) {
  const { lang, fn, config, persisted, engines, busy, canManage, locked } = props;
  const t = (key: string) => gp(lang, key);
  const [picker, setPicker] = useState<Picker | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [applied, setApplied] = useState(false);

  const { presetKey, onPresetDone } = props;
  useEffect(() => {
    if (!presetKey) return;
    setPicker({ mode: canManage ? "add" : "replace", target: "primary", key: presetKey });
    setError(null);
    onPresetDone();
  }, [presetKey, canManage, onPresetDone]);

  const engine = (key: string | null) => (key ? engines.find((e) => e.key === key) : undefined);
  const identity = (key: string) => {
    const gen = engine(key);
    return gen ? generatorIdentity(gen) : key;
  };
  const name = (key: string) => {
    const gen = engine(key);
    if (!gen) return key;
    return gen.custom?.displayName ?? `${gen.model}${gen.quality ? ` · ${gen.quality}` : ""}`;
  };

  function open(next: Picker) {
    setPicker(next);
    setError(null);
    setApplied(false);
  }

  function apply() {
    if (!picker || !picker.key) return;
    const key = picker.key;
    const pool = [...(config.primary ? [config.primary] : []), ...config.additional];
    if (picker.mode === "add") {
      if (pool.includes(key)) return setError(t("gp_err_same"));
      if (pool.some((k) => identity(k) === identity(key))) return setError(t("gp_err_twin"));
      props.onPatch({ additional: [...config.additional, key] });
    } else {
      const replaced = picker.target === "primary" ? config.primary : config.additional[picker.target];
      const others = pool.filter((k) => k !== replaced);
      if (others.includes(key)) return setError(t("gp_err_same"));
      if (others.some((k) => identity(k) === identity(key))) return setError(t("gp_err_twin"));
      if (picker.target === "primary") {
        props.onPatch({ primary: key, ...(config.backup === key ? { backup: null } : {}) });
      } else {
        const additional = [...config.additional];
        additional[picker.target] = key;
        props.onPatch({ additional });
      }
    }
    setPicker(null);
    setError(null);
    setApplied(true);
  }

  function move(index: number, by: -1 | 1) {
    const additional = [...config.additional];
    const other = index + by;
    const a = additional[index];
    const b = additional[other];
    if (a === undefined || b === undefined) return;
    additional[index] = b;
    additional[other] = a;
    props.onPatch({ additional });
  }

  function card(key: string | null, target: Target) {
    const gen = engine(key);
    const isPrimary = target === "primary";
    const index = isPrimary ? 0 : target;
    const enabled = key ? persisted.generators[key]?.enabled === true : false;
    const added = gen?.custom;
    const cannotSwitch = !key || (Boolean(added) && (!canManage || !added?.contract || added?.retired === true));
    const reason = key && enabled ? busy?.[key] : undefined;
    const limit = key ? persisted.generators[key]?.parallel : undefined;
    const mayEdit = isPrimary || canManage;
    return (
      <div key={`${String(target)}-${key ?? "none"}`} className="min-w-0 rounded-lg border border-border/60 bg-background p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            {isPrimary ? t("gp_primary") : `${t("gp_additional")} ${index + 1}`} · {t("gp_priority")} {isPrimary ? 1 : index + 2}
          </span>
          {key && (
            <span className={`${chip} ${!enabled ? "border-border/60 bg-muted/50 text-muted-foreground" : reason ? "border-amber-200 bg-amber-50 text-amber-800" : "border-emerald-200 bg-emerald-50 text-emerald-700"}`}>
              {!enabled ? t("gp_disabled") : reason === "paused" ? t("gp_paused") : reason ? t("gp_full") : t("gp_enabled")}
            </span>
          )}
        </div>
        {key ? (
          <div className="mt-2 min-w-0">
            <p className="break-words text-xs font-semibold text-foreground">{name(key)}</p>
            <p className="text-[11px] text-muted-foreground">{gen?.provider ?? "—"}</p>
            <p className="break-all font-mono text-[11px] text-muted-foreground">{gen?.model ?? key}</p>
            <p className="mt-1 text-[10px] text-muted-foreground">
              {t("gp_limit")}: {limit === undefined || limit === "auto" ? t("gp_limit_auto") : limit}
              {added && added.costUsd === null ? ` · ${t("gp_cost_unknown")}` : ""}
            </p>
          </div>
        ) : (
          <p className="mt-2 text-xs text-muted-foreground">{t("gp_none")}</p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {key && (
            <label className={`inline-flex items-center gap-1.5 text-xs ${cannotSwitch ? "opacity-50" : ""}`}>
              <input
                type="checkbox"
                className="h-3.5 w-3.5"
                checked={enabled}
                disabled={locked || cannotSwitch}
                onChange={(e) => props.onToggle(key, e.target.checked)}
              />
              {t("gp_switch")}
            </label>
          )}
          <button type="button" className={btn} disabled={locked || !mayEdit}
            onClick={() => open({ mode: "replace", target, key: "" })}>
            <Repeat className="h-3 w-3" />
            {key ? t("gp_replace") : t("gp_choose")}
          </button>
          {!isPrimary && (
            <>
              <button type="button" className={btn} aria-label={t("gp_up")} title={t("gp_up")}
                disabled={locked || !canManage || index === 0} onClick={() => move(index, -1)}>
                <ArrowUp className="h-3 w-3" />
              </button>
              <button type="button" className={btn} aria-label={t("gp_down")} title={t("gp_down")}
                disabled={locked || !canManage || index === config.additional.length - 1} onClick={() => move(index, 1)}>
                <ArrowDown className="h-3 w-3" />
              </button>
              <button type="button" className={btn} disabled={locked || !canManage}
                onClick={() => props.onPatch({ additional: config.additional.filter((_, i) => i !== index) })}>
                <Trash2 className="h-3 w-3" />
                {t("gp_remove")}
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  const pool = [...(config.primary ? [config.primary] : []), ...config.additional];
  const fieldCls = "w-full rounded-md border border-border/60 bg-background px-2 py-1.5 text-xs outline-hidden focus:border-primary/60";

  return (
    <div className="space-y-2">
      <div className="grid gap-2 md:grid-cols-2">
        {card(config.primary, "primary")}
        {config.additional.map((key, index) => card(key, index))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={btn} disabled={locked || !canManage}
          onClick={() => open({ mode: "add", target: "primary", key: "" })}>
          <Plus className="h-3 w-3" />
          {t("gp_add").replace(/^\+\s*/, "")}
        </button>
        {!canManage && <span className="text-[10px] text-muted-foreground">{t("gp_super_only")}</span>}
        {applied && <span role="status" className="text-[10px] text-muted-foreground">{t("gp_after_apply")}</span>}
      </div>

      {picker && (
        <div className="space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-3">
          <p className="text-xs font-semibold text-foreground">{t("gp_pick_title")}</p>
          <label className="block text-[11px] text-muted-foreground">
            {t("gp_pick_model")}
            <select className={`${fieldCls} mt-1`} value={picker.key}
              onChange={(e) => { setPicker({ ...picker, key: e.target.value }); setError(null); }}>
              <option value="">—</option>
              {fn.candidates.map((c) => (
                <option key={c.key} value={c.key}>
                  {name(c.key)} · {c.provider} · {c.model}{pool.includes(c.key) ? ` — ${t("gp_in_pool")}` : ""}
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-wrap gap-4 text-xs">
            <label className="inline-flex items-center gap-1.5">
              <input type="radio" name={`mode-${fn.id}`} checked={picker.mode === "replace"}
                onChange={() => setPicker({ ...picker, mode: "replace" })} />
              {t("gp_do_replace")}
            </label>
            <label className={`inline-flex items-center gap-1.5 ${canManage ? "" : "opacity-50"}`}>
              <input type="radio" name={`mode-${fn.id}`} checked={picker.mode === "add"} disabled={!canManage}
                onChange={() => setPicker({ ...picker, mode: "add" })} />
              {t("gp_do_add")}
            </label>
          </div>
          {picker.mode === "replace" && (
            <label className="block text-[11px] text-muted-foreground">
              {t("gp_which")}
              <select className={`${fieldCls} mt-1`} value={String(picker.target)}
                onChange={(e) => setPicker({ ...picker, target: e.target.value === "primary" ? "primary" : Number(e.target.value) })}>
                <option value="primary">{t("gp_primary")}{config.primary ? ` — ${name(config.primary)}` : ""}</option>
                {canManage && config.additional.map((key, index) => (
                  <option key={key} value={index}>{t("gp_additional")} {index + 1} — {name(key)}</option>
                ))}
              </select>
            </label>
          )}
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
          <p className="text-[10px] text-muted-foreground">{t("gp_missing_model")}</p>
          <div className="flex gap-2">
            <button type="button" className={btn} disabled={!picker.key} onClick={apply}>{t("gp_apply")}</button>
            <button type="button" className={btn} onClick={() => { setPicker(null); setError(null); }}>{t("gp_cancel")}</button>
          </div>
        </div>
      )}

      <p className="text-[10px] text-muted-foreground">{t("gp_how")}</p>
    </div>
  );
}
