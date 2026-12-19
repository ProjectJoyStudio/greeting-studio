// AI Content Marking Management: Marking Settings and Providers and Marking Engines (order 31).
// Reading needs the viewing right; saving is offered only to Admin and Super Admin and is checked
// again on the server and in the database, which also keeps every version and the audit record.
import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  APPEARANCE_LIMITS, ENGINE_SLOTS, MARK_CORNERS, RATE_MAX, RATE_UNITS, RULE_MEDIA, RULE_MODES, engineFitsSlot, engineState,
  type ConfigSection, type EngineSelection, type MarkAppearance, type MarkEnginesData, type MarkRates, type MarkRatesData, type MarkRules,
  type MarkSettingsData, type RateUnit, type RuleMode,
} from "@/lib/content-marking/admin-model";
import { loadMarkEnginesFn, loadMarkRatesFn, loadMarkSettingsFn, saveMarkConfigFn } from "@/lib/content-marking/admin.functions";
import { pickIconTone, type IconTone } from "@/lib/content-marking/icon";
import {
  Badge, F, Fields, Id, Loaded, Shell, StateBadge, Table, card, coded, field, fmt, heading, hint, primaryButton, td,
  useMark, useMarkQuery, useMarkRights, type Tr,
} from "./shared";

// The unchanged official European Commission files (src/lib/content-marking/eu-icons).
const ICONS = import.meta.glob<string>("../../../lib/content-marking/eu-icons/*.svg", { query: "?url", import: "default", eager: true });
const iconUrl = (name: string): string | null => Object.entries(ICONS).find(([path]) => path.endsWith(`/${name}.svg`))?.[1] ?? null;

/** Saves one section and reloads what is stored, so the page never shows an unsaved value as saved. */
function useSave(section: ConfigSection, version: number, reloadKey: string) {
  const client = useQueryClient();
  const save = useServerFn(saveMarkConfigFn);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const run = async (value: Record<string, unknown>) => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    try {
      const result = await save({ data: { section, value, expectedVersion: version } });
      setNote(result.ok ? "saved" : `save_${result.code}`);
    } catch {
      setNote("save_failed");
    } finally {
      await client.invalidateQueries({ queryKey: ["content-marking-admin", reloadKey] });
      setBusy(false);
    }
  };
  return { busy, note, run };
}
const SaveNote = ({ note, t }: { note: string | null; t: Tr }) =>
  note ? <p role="status" className={`mt-2 text-xs ${note === "saved" ? "text-muted-foreground" : "text-destructive"}`}>{t(note)}</p> : null;

export function MarkingSettingsPage() {
  const { t, lang } = useMark();
  const rights = useMarkRights();
  const load = useServerFn(loadMarkSettingsFn);
  const q = useMarkQuery(["settings"], () => load());
  return (
    <Shell t={t} title={t("nav_settings")} intro={t("set_intro")}>
      <Loaded q={q} t={t}>
        {(data) => (
          <div className="space-y-5">
            <p className={`${card} text-xs text-muted-foreground`}>{t("set_connected")}</p>
            {rights && !rights.manage && <p className={hint}>{t("read_only")}</p>}
            <AppearanceForm t={t} data={data} canSave={rights?.manage === true} />
            <RulesForm t={t} data={data} canSave={rights?.manage === true} />
            <section className="space-y-2">
              <h2 className={heading}>{t("set_history")}</h2>
              <p className={hint}>{t("set_history_hint")}</p>
              {data.history.length === 0 ? <p className={`${card} ${hint}`}>{t("empty")}</p> : (
                <Table head={[t("when"), t("set_section"), t("version"), t("rule_version"), t("changed_by")]}>
                  {data.history.map((h) => (
                    <tr key={`${h.section}:${h.version}`}>
                      <td className={td}>{fmt(h.changedAt, lang)}</td>
                      <td className={td}>{coded(t, "section", h.section)}</td>
                      <td className={td}>{h.version}</td>
                      <td className={td}>{h.ruleVersion ?? t("na")}</td>
                      <td className={td}>{h.changedBy ? <Id value={h.changedBy} /> : t("na")}</td>
                    </tr>
                  ))}
                </Table>
              )}
            </section>
          </div>
        )}
      </Loaded>
    </Shell>
  );
}

// Three fixed sample backgrounds. Nothing is generated and no customer file is used.
const PANELS = [
  { key: "light", css: "#f3ece1", corners: ["#f3ece1", "#f3ece1", "#f3ece1", "#f3ece1"] },
  { key: "dark", css: "#1f2530", corners: ["#1f2530", "#1f2530", "#1f2530", "#1f2530"] },
  // top-left, top-right, bottom-left, bottom-right
  { key: "mixed", css: "linear-gradient(135deg, #f6e7c9 0%, #c98f6b 50%, #2b2f45 100%)", corners: ["#f6e7c9", "#c98f6b", "#c98f6b", "#2b2f45"] },
] as const;
const CORNER_INDEX = { "top-left": 0, "top-right": 1, "bottom-left": 2, "bottom-right": 3 } as const;
const toneOver = (hex: string): IconTone => pickIconTone([parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16), 255]);
const PANEL = { width: 280, height: 210 };
// The disc's own box inside the official artboard (the same numbers icon.ts uses).
const ART = { x: 89.28, y: 100.72, size: 365.49, height: 566.93 };
const ART_WIDTH: Record<string, number> = { ai: 566.93, "ai-generated": 1789.84, "ai-modified": 1700.79 };

function PreviewPanel({ a, panel, kind, t }: { a: MarkAppearance; panel: (typeof PANELS)[number]; kind: "ai" | "ai-generated" | "ai-modified"; t: Tr }) {
  const tone = a.autoContrast ? toneOver(panel.corners[CORNER_INDEX[a.corner]]) : a.fixedTone;
  const url = iconUrl(`${kind}-${tone}${a.variant === "transparent" ? "-transparent" : ""}`);
  const short = Math.min(PANEL.width, PANEL.height);
  const size = (short * a.sizePercent) / 100;
  const margin = (short * a.marginPercent) / 100;
  const k = size / ART.size;
  // The visible part of the official file: the disc, and for the worded icons the wording beside it.
  const visibleWidth = ((ART_WIDTH[kind] ?? ART_WIDTH["ai"] ?? ART.height) - 2 * ART.x) * k;
  const left = (a.corner.endsWith("left") ? margin : PANEL.width - margin - visibleWidth) - ART.x * k;
  const top = (a.corner.startsWith("top") ? margin : PANEL.height - margin - size) - ART.y * k;
  return (
    <figure className="min-w-0">
      <div className="relative overflow-hidden rounded-lg border border-border/60" style={{ width: PANEL.width, maxWidth: "100%", height: PANEL.height, background: panel.css }}>
        {url && <img src={url} alt={t("icon_alt")} className="pointer-events-none absolute max-w-none select-none" style={{ left, top, height: ART.height * k }} />}
      </div>
      <figcaption className={`${hint} mt-1`}>{t(`bg_${panel.key}`)} · {t(`tone_${tone}`)}</figcaption>
    </figure>
  );
}

function AppearanceForm({ t, data, canSave }: { t: Tr; data: MarkSettingsData; canSave: boolean }) {
  const stored = data.appearance;
  const [a, setA] = useState<MarkAppearance>(stored.value);
  // The fields follow what is stored whenever it changes.
  useEffect(() => { setA(stored.value); }, [stored.value, stored.version]);
  const { busy, note, run } = useSave("appearance", stored.version, "settings");
  const changed = JSON.stringify(a) !== JSON.stringify(stored.value);
  const set = (patch: Partial<MarkAppearance>) => setA((prev) => ({ ...prev, ...patch }));
  const kinds = a.label === "basic" ? (["ai"] as const) : (["ai-generated", "ai-modified"] as const);
  const label = "flex flex-col gap-1 text-xs text-muted-foreground";
  return (
    <form className={card} onSubmit={(e) => { e.preventDefault(); if (canSave && changed) void run(a); }}>
      <h2 className={heading}>{t("ap_title")}</h2>
      <p className={`${hint} mt-1 max-w-3xl`}>{t("ap_hint")}</p>
      <fieldset disabled={!canSave || busy} className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className={label}>
          {t("ap_variant")}
          <select className={field} value={a.variant} onChange={(e) => set({ variant: e.target.value === "solid" ? "solid" : "transparent" })}>
            <option value="transparent">{t("ap_variant_transparent")}</option>
            <option value="solid">{t("ap_variant_solid")}</option>
          </select>
        </label>
        <label className={label}>
          {t("ap_label")}
          <select className={field} value={a.label} onChange={(e) => set({ label: e.target.value === "specific" ? "specific" : "basic" })}>
            <option value="basic">{t("ap_label_basic")}</option>
            <option value="specific">{t("ap_label_specific")}</option>
          </select>
        </label>
        <label className={label}>
          {t("ap_corner")}
          <select className={field} value={a.corner} onChange={(e) => set({ corner: MARK_CORNERS.find((c) => c === e.target.value) ?? "bottom-right" })}>
            {MARK_CORNERS.map((c) => <option key={c} value={c}>{t(`corner_${c}`)}</option>)}
          </select>
        </label>
        <label className={label}>
          {t("ap_size")}: {a.sizePercent}%
          <input type="range" min={APPEARANCE_LIMITS.size.min} max={APPEARANCE_LIMITS.size.max} step={APPEARANCE_LIMITS.size.step}
            value={a.sizePercent} onChange={(e) => set({ sizePercent: Number(e.target.value) })} />
        </label>
        <label className={label}>
          {t("ap_margin")}: {a.marginPercent}%
          <input type="range" min={APPEARANCE_LIMITS.margin.min} max={APPEARANCE_LIMITS.margin.max} step={APPEARANCE_LIMITS.margin.step}
            value={a.marginPercent} onChange={(e) => set({ marginPercent: Number(e.target.value) })} />
        </label>
        <label className="flex items-center gap-2 text-xs text-foreground">
          <input type="checkbox" checked={a.autoContrast} onChange={(e) => set({ autoContrast: e.target.checked })} />
          {t("ap_auto")}
        </label>
        {!a.autoContrast && (
          <label className={label}>
            {t("ap_fixed")}
            <select className={field} value={a.fixedTone} onChange={(e) => set({ fixedTone: e.target.value === "white" ? "white" : "black" })}>
              <option value="black">{t("tone_black")}</option>
              <option value="white">{t("tone_white")}</option>
            </select>
          </label>
        )}
      </fieldset>
      <p className={`${hint} mt-2`}>{t("ap_limits")}</p>
      <h3 className="mt-4 text-xs font-semibold text-foreground">{t("ap_preview")}</h3>
      <p className={hint}>{t("ap_preview_hint")}</p>
      <div className="mt-2 flex flex-wrap gap-3">
        {kinds.flatMap((kind) => PANELS.map((panel) => <PreviewPanel key={`${kind}:${panel.key}`} a={a} panel={panel} kind={kind} t={t} />))}
      </div>
      {canSave && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="submit" className={primaryButton} disabled={busy || !changed}>{t("save")}</button>
          <span className={hint}>{t("version")}: {stored.version}{stored.updatedAt ? ` · ${stored.updatedAt.slice(0, 10)}` : ""}</span>
        </div>
      )}
      <SaveNote note={note} t={t} />
    </form>
  );
}

function RulesForm({ t, data, canSave }: { t: Tr; data: MarkSettingsData; canSave: boolean }) {
  const stored = data.rules;
  const [rules, setRules] = useState<MarkRules>(stored.value);
  useEffect(() => { setRules(stored.value); }, [stored.value, stored.version]);
  const { busy, note, run } = useSave("rules", stored.version, "settings");
  const changed = JSON.stringify(rules) !== JSON.stringify(stored.value);
  const modeOf = (product: string, media: (typeof RULE_MEDIA)[number]): RuleMode => rules[product]?.[media] ?? "standard";
  const setMode = (product: string, media: (typeof RULE_MEDIA)[number], mode: RuleMode) => setRules((prev) => {
    const row = { ...(prev[product] ?? {}) };
    if (mode === "standard") delete row[media]; else row[media] = mode;
    const next = { ...prev };
    if (Object.keys(row).length === 0) delete next[product]; else next[product] = row;
    return next;
  });
  return (
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (canSave && changed) void run(rules); }}>
      <h2 className={heading}>{t("rules_title")}</h2>
      <p className={`${hint} max-w-3xl`}>{t("rules_hint")}</p>
      <Table head={[t("rules_central"), ...RULE_MEDIA.map((m) => coded(t, "media", m) ?? m)]}>
        {(["visible", "watermark", "credentials"] as const).map((channel) => (
          <tr key={channel}>
            <td className={td}>{t(`ch_${channel}`)}</td>
            {RULE_MEDIA.map((m) => <td key={m} className={td}>{coded(t, "dec", data.mandatory[m][channel])}</td>)}
          </tr>
        ))}
      </Table>
      <p className={hint}>{t("rules_central_hint")} {t("rule_version")}: {data.ruleVersion}</p>
      <p className={`${hint} max-w-3xl`}>{t("rules_book_note")}</p>
      <fieldset disabled={!canSave || busy}>
        <Table head={[t("product"), ...RULE_MEDIA.map((m) => coded(t, "media", m) ?? m)]}>
          {data.products.map((product) => (
            <tr key={product}>
              <td className={td}>{coded(t, "product", product)}</td>
              {RULE_MEDIA.map((m) => (
                <td key={m} className={td}>
                  <select className={field} aria-label={`${coded(t, "product", product)} · ${coded(t, "media", m)}`} value={modeOf(product, m)}
                    onChange={(e) => setMode(product, m, RULE_MODES.find((x) => x === e.target.value) ?? "standard")}>
                    {RULE_MODES.map((x) => <option key={x} value={x}>{t(`rule_${x}`)}</option>)}
                  </select>
                </td>
              ))}
            </tr>
          ))}
        </Table>
      </fieldset>
      {canSave && (
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" className={primaryButton} disabled={busy || !changed}>{t("save")}</button>
          <span className={hint}>{t("version")}: {stored.version}</span>
        </div>
      )}
      <SaveNote note={note} t={t} />
    </form>
  );
}

// ---- Providers and Marking Engines ----
export function MarkingEnginesPage() {
  const { t, lang } = useMark();
  const rights = useMarkRights();
  const load = useServerFn(loadMarkEnginesFn);
  const q = useMarkQuery(["engines"], () => load());
  return (
    <Shell t={t} title={t("nav_engines")} intro={t("eng_intro")}>
      <Loaded q={q} t={t}>
        {(data) => (
          <div className="space-y-5">
            {rights && !rights.manage && <p className={hint}>{t("read_only")}</p>}
            <SelectionForm t={t} data={data} canSave={rights?.manage === true} />
            {/* Rates are financial data: asked for and shown only to Admins and the Super Admin. */}
            {rights?.manage === true && <RatesSection t={t} />}
            <section className="space-y-2">
              <h2 className={heading}>{t("eng_list")}</h2>
              <p className={hint}>{t("eng_list_hint")}</p>
              <ul className="space-y-3">
                {data.engines.map((e) => (
                  <li key={e.id} className={card}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="min-w-0 break-all text-sm font-medium text-foreground">{e.id}</span>
                      <StateBadge state={engineState(e)} t={t} />
                      <Badge tone="muted">{t(`ch_${e.channel}`)}</Badge>
                      {e.paid && <Badge tone="warn">{t("eng_paid")}</Badge>}
                    </div>
                    <Fields>
                      <F label={t("eng_source")}>{coded(t, "source", e.source)}</F>
                      <F label={t("media")}>{e.media.map((m) => coded(t, "media", m)).join(", ")}</F>
                      <F label={t("eng_formats")}>{e.formats.join(", ")}</F>
                      <F label={t("eng_builtin_role")}>{t(`role_${e.role}`)}</F>
                      <F label={t("eng_availability")}>{e.available ? t("eng_ready") : coded(t, "reason", e.reason) ?? t("na")}</F>
                      <F label={t("eng_applied")}>{e.applied}</F>
                      <F label={t("eng_failures")}>{e.failures}{e.lastFailure ? ` · ${fmt(e.lastFailure, lang)}` : ""}{e.lastReason ? ` · ${e.lastReason}` : ""}</F>
                      <F label={t("eng_unavailable_count")}>{e.unavailable}</F>
                    </Fields>
                  </li>
                ))}
              </ul>
            </section>
            <section className="space-y-2">
              <h2 className={heading}>{t("prov_title")}</h2>
              <p className={`${hint} max-w-3xl`}>{t("prov_hint")}</p>
              <Table head={[t("provider"), t("model"), t("eng_formats"), t("prov_activation"), t("ch_credentials"), t("ch_watermark"), t("prov_scheme")]}>
                {data.providers.map((p) => (
                  <tr key={`${p.provider}:${p.model ?? ""}:${p.format}`}>
                    <td className={td}>{p.provider}</td>
                    <td className={td}>{p.model ?? t("prov_all_models")}</td>
                    <td className={td}>{p.format}</td>
                    <td className={td}>{coded(t, "act", p.activation)}</td>
                    <td className={td}>{coded(t, "expect", p.credentials)}</td>
                    <td className={td}>{coded(t, "expect", p.watermark)}</td>
                    <td className={td}>{p.scheme ?? t("na")}{p.scheme && !p.publicDetector ? ` · ${t("prov_no_detector")}` : ""}</td>
                  </tr>
                ))}
              </Table>
            </section>
          </div>
        )}
      </Loaded>
    </Shell>
  );
}

function SelectionForm({ t, data, canSave }: { t: Tr; data: MarkEnginesData; canSave: boolean }) {
  const stored = data.selection;
  const [sel, setSel] = useState<EngineSelection>(stored.value);
  useEffect(() => { setSel(stored.value); }, [stored.value, stored.version]);
  const { busy, note, run } = useSave("engines", stored.version, "engines");
  const options = useMemo(
    () => Object.fromEntries(ENGINE_SLOTS.map((slot) => [slot, data.engines.filter((e) => e.source !== "provider" && engineFitsSlot(e, slot))])),
    [data.engines],
  );
  const changed = JSON.stringify(sel) !== JSON.stringify(stored.value);
  const set = (slot: (typeof ENGINE_SLOTS)[number], which: "primary" | "backup", id: string) => setSel((prev) => {
    const row = { primary: prev[slot]?.primary ?? null, backup: prev[slot]?.backup ?? null, [which]: id || null };
    const next = { ...prev };
    if (!row.primary && !row.backup) delete next[slot]; else next[slot] = row;
    return next;
  });
  const clash = ENGINE_SLOTS.some((slot) => sel[slot]?.primary && sel[slot]?.primary === sel[slot]?.backup);
  return (
    <form className={card} onSubmit={(e) => { e.preventDefault(); if (canSave && changed && !clash) void run(sel); }}>
      <h2 className={heading}>{t("sel_title")}</h2>
      <p className={`${hint} mt-1 max-w-3xl`}>{t("sel_hint")}</p>
      <fieldset disabled={!canSave || busy} className="mt-3 grid gap-3 sm:grid-cols-2">
        {ENGINE_SLOTS.map((slot) => (
          <div key={slot} className="min-w-0 rounded-lg border border-border/60 bg-background p-3">
            <p className="text-xs font-semibold text-foreground">{t(`slot_${slot}`)}</p>
            {(["primary", "backup"] as const).map((which) => (
              <label key={which} className="mt-2 flex flex-col gap-1 text-xs text-muted-foreground">
                {t(`role_${which}`)}
                <select className={`${field} w-full min-w-0`} value={sel[slot]?.[which] ?? ""} onChange={(e) => set(slot, which, e.target.value)}>
                  <option value="">{t("sel_builtin")}</option>
                  {(options[slot] ?? []).map((e) => <option key={e.id} value={e.id}>{e.id}{e.available ? "" : ` (${t("state_unavailable")})`}</option>)}
                </select>
              </label>
            ))}
          </div>
        ))}
      </fieldset>
      {clash && <p role="alert" className="mt-2 text-xs text-destructive">{t("sel_clash")}</p>}
      {canSave && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="submit" className={primaryButton} disabled={busy || !changed || clash}>{t("save")}</button>
          <span className={hint}>{t("version")}: {stored.version}</span>
        </div>
      )}
      <SaveNote note={note} t={t} />
    </form>
  );
}

// ---- Calculation rates (order 32.1) ----
// What one unit of an engine's recorded usage costs, for the estimate on the expenses page. A
// rate never limits, stops or charges anything. Admin and Super Admin only (the server decides).
function RatesSection({ t }: { t: Tr }) {
  const load = useServerFn(loadMarkRatesFn);
  const q = useMarkQuery(["rates"], () => load());
  return <Loaded q={q} t={t}>{(data) => <RatesForm t={t} data={data} />}</Loaded>;
}

type RateDraft = { rate: string; currency: string; unit: RateUnit };
const draftsOf = (data: MarkRatesData): Record<string, RateDraft> => Object.fromEntries(data.engines.map((e) => {
  const stored = data.rates.value[e.id];
  return [e.id, stored ? { rate: String(stored.rate), currency: stored.currency, unit: stored.unit } : { rate: "", currency: data.currency, unit: "file" as RateUnit }];
}));
/** The value to save, or null when a filled row is not valid. A row without a rate is left out. */
function ratesOf(drafts: Record<string, RateDraft>): MarkRates | null {
  const out: MarkRates = {};
  for (const [id, d] of Object.entries(drafts)) {
    if (d.rate.trim() === "") continue;
    const rate = Number(d.rate);
    const currency = d.currency.trim().toUpperCase();
    if (!Number.isFinite(rate) || rate < 0 || rate > RATE_MAX || !/^[A-Z]{3}$/.test(currency)) return null;
    out[id] = { rate, currency, unit: d.unit };
  }
  return out;
}

function RatesForm({ t, data }: { t: Tr; data: MarkRatesData }) {
  const stored = data.rates;
  const [drafts, setDrafts] = useState<Record<string, RateDraft>>(() => draftsOf(data));
  useEffect(() => { setDrafts(draftsOf(data)); }, [data]);
  const { busy, note, run } = useSave("rates", stored.version, "rates");
  const value = ratesOf(drafts);
  const changed = value !== null && JSON.stringify(value) !== JSON.stringify(ratesOf(draftsOf(data)));
  const set = (id: string, patch: Partial<RateDraft>) => setDrafts((prev) => {
    const current = prev[id];
    return current ? { ...prev, [id]: { ...current, ...patch } } : prev;
  });
  return (
    <form className={card} onSubmit={(e) => { e.preventDefault(); if (value && changed) void run(value); }}>
      <h2 className={heading}>{t("rates_title")}</h2>
      <p className={`${hint} mt-1 max-w-3xl`}>{t("rates_hint")}</p>
      <fieldset disabled={busy} className="mt-3">
        <Table head={[t("eng_engine"), t("rate_col"), t("rate_currency"), t("rate_unit")]}>
          {data.engines.map((e) => {
            const d = drafts[e.id];
            if (!d) return null;
            return (
              <tr key={e.id}>
                <td className={td}><span className="break-all">{e.id}</span>{e.paid ? <> <Badge tone="warn">{t("eng_paid")}</Badge></> : null}</td>
                <td className={td}>
                  <input type="number" inputMode="decimal" min={0} max={RATE_MAX} step="any" className={`${field} w-32`} aria-label={`${e.id} · ${t("rate_col")}`}
                    placeholder={t("rate_none")} value={d.rate} onChange={(ev) => set(e.id, { rate: ev.target.value })} />
                </td>
                <td className={td}>
                  <input type="text" maxLength={3} className={`${field} w-20 uppercase`} aria-label={`${e.id} · ${t("rate_currency")}`}
                    value={d.currency} onChange={(ev) => set(e.id, { currency: ev.target.value })} />
                </td>
                <td className={td}>
                  <select className={field} aria-label={`${e.id} · ${t("rate_unit")}`} value={d.unit}
                    onChange={(ev) => set(e.id, { unit: RATE_UNITS.find((u) => u === ev.target.value) ?? "file" })}>
                    {RATE_UNITS.map((u) => <option key={u} value={u}>{t(`rate_unit_${u}`)}</option>)}
                  </select>
                </td>
              </tr>
            );
          })}
        </Table>
      </fieldset>
      {value === null && <p role="alert" className="mt-2 text-xs text-destructive">{t("rate_invalid")}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="submit" className={primaryButton} disabled={busy || !changed}>{t("save")}</button>
        <span className={hint}>{t("version")}: {stored.version}</span>
      </div>
      <SaveNote note={note} t={t} />
    </form>
  );
}
