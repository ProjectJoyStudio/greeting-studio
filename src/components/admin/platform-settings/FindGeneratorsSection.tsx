// "Find and add generators" of Admin → Generators: the stored provider catalog
// filtered by product and function. Opening it never contacts a provider;
// refresh, provider search and adding are explicit Super Admin actions.
import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, Plus, RefreshCw, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { Lang } from "@/lib/i18n/types";
import {
  CATALOG_PROVIDERS,
  FUNCTION_CAPABILITY,
  PROVIDERS,
  entriesFor,
  isNewlyDiscovered,
  isStale,
  type CatalogEntry,
  type CatalogProvider,
  type Compatibility,
} from "@/lib/admin/generators/catalog";
import { DRAFT_PROVIDERS, contractFor, type CustomGeneratorRecord, type CustomProvider } from "@/lib/admin/generators/custom";
import {
  loadGeneratorCatalog,
  loadGeneratorModelDetails,
  refreshGeneratorCatalog,
  saveGeneratorCatalogSchedule,
  searchGeneratorCatalog,
  type CatalogView,
} from "@/lib/admin/generators/generators.functions";
import type { GeneratorFeatureDef } from "@/lib/admin/generators/registry";
import type { AddGeneratorValues } from "./AddGeneratorForm";
import { gc, gcError } from "./generators-catalog-i18n";
import { gxError } from "./generators-custom-i18n";

const inputCls =
  "w-full rounded-md border border-border/60 bg-background px-2 py-1.5 text-xs outline-none focus:border-primary/60";
const labelCls = "text-[11px] font-medium uppercase tracking-wide text-muted-foreground";
const SHOWN = 40;

const BADGE: Record<Compatibility, string> = {
  ready: "border-emerald-200 bg-emerald-50 text-emerald-800",
  needs_adapter: "border-amber-200 bg-amber-50 text-amber-800",
  unavailable: "border-rose-200 bg-rose-50 text-rose-700",
  unverified: "border-border bg-muted text-muted-foreground",
};

export function FindGeneratorsSection(props: {
  lang: Lang;
  t: (key: string) => string;
  features: GeneratorFeatureDef[];
  custom: CustomGeneratorRecord[];
  canManage: boolean;
  /** Contacting a provider for its listing stays with the Super Admin. */
  canRefresh: boolean;
  /** True while the panel has unsaved routing changes or is saving. */
  locked: boolean;
  /** Stores a model switched off; resolves to an error code or null. */
  onAdd: (values: AddGeneratorValues) => Promise<string | null>;
  onManual: () => void;
}) {
  const { lang, t, canManage, canRefresh } = props;
  const read = useServerFn(loadGeneratorCatalog);
  const refresh = useServerFn(refreshGeneratorCatalog);
  const searchAt = useServerFn(searchGeneratorCatalog);
  const details = useServerFn(loadGeneratorModelDetails);
  const storeSchedule = useServerFn(saveGeneratorCatalogSchedule);

  const products = useMemo(
    () => props.features
      .map((f) => ({ ...f, functions: f.functions.filter((fn) => FUNCTION_CAPABILITY[fn.id]) }))
      .filter((f) => f.functions.length > 0),
    [props.features],
  );
  const [productId, setProductId] = useState(products[0]?.id ?? "");
  const product = products.find((p) => p.id === productId) ?? products[0];
  const [functionId, setFunctionId] = useState(product?.functions[0]?.id ?? "");
  const fn = product?.functions.find((f) => f.id === functionId) ?? product?.functions[0];
  const [provider, setProvider] = useState<CatalogProvider | "">("");
  const [search, setSearch] = useState("");
  const [view, setView] = useState<CatalogView | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [auto, setAuto] = useState<{ enabled: boolean; hours: string } | null>(null);

  async function load() {
    try {
      const next = await read();
      setView(next);
      if (next.schedule) setAuto({ enabled: next.schedule.enabled, hours: String(next.schedule.intervalHours) });
    } catch {
      setMessage({ ok: false, text: gcError(lang, "generic") });
    }
  }
  // Reads the stored snapshot only.
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const entries = useMemo(
    () => (view && fn ? entriesFor(view.models, fn.id, provider || null, search) : []),
    [view, fn, provider, search],
  );
  const stateOf = (name: string) => view?.sync.find((s) => s.provider === name);
  const fresh = (entry: CatalogEntry) => isNewlyDiscovered(entry.model, stateOf(entry.model.provider));
  const newOnes = entries.filter(fresh);
  const isAdded = (entry: CatalogEntry) => props.custom.some((r) =>
    !r.retired && r.provider === entry.model.provider && r.model === entry.model.model && r.capability === entry.assessment.capability);

  async function act(id: string, run: () => Promise<{ ok: true; found?: number } | { ok: false; code: string }>, done?: (found?: number) => string) {
    if (busy) return;
    setBusy(id);
    setMessage(null);
    try {
      const result = await run();
      if (!result.ok) setMessage({ ok: false, text: gcError(lang, result.code) });
      else {
        await load();
        if (done) setMessage({ ok: true, text: done(result.found) });
      }
    } catch {
      setMessage({ ok: false, text: gcError(lang, "generic") });
    } finally {
      setBusy(null);
    }
  }

  async function refreshAll() {
    const targets = provider ? [provider] : PROVIDERS.filter((p) => p.discovery === "listing").map((p) => p.id as CatalogProvider);
    if (provider && PROVIDERS.find((p) => p.id === provider)?.discovery !== "listing") {
      setMessage({ ok: false, text: gcError(lang, "listing_not_supported") });
      return;
    }
    if (busy) return;
    setBusy("refresh");
    setMessage(null);
    const failed: string[] = [];
    for (const target of targets) {
      try {
        const result = await refresh({ data: { provider: target } });
        if (!result.ok) failed.push(`${target}: ${gcError(lang, result.code)}`);
      } catch {
        failed.push(`${target}: ${gcError(lang, "generic")}`);
      }
    }
    await load();
    if (failed.length) setMessage({ ok: false, text: failed.join(" ") });
    setBusy(null);
  }

  async function add(entry: CatalogEntry) {
    if (busy || !fn) return;
    setBusy(`add:${entry.model.provider}:${entry.model.model}`);
    setMessage(null);
    const assign = entry.assessment.state === "ready"
      || (entry.assessment.reason === "no_capability_metadata" && contractFor(entry.model.provider as CustomProvider, entry.assessment.capability)?.functions.includes(fn.id) === true
        && !contractFor(entry.model.provider as CustomProvider, entry.assessment.capability)?.profile);
    const code = await props.onAdd({
      provider: entry.model.provider,
      model: entry.model.model,
      displayName: (entry.model.name || entry.model.model).slice(0, 120),
      capability: entry.assessment.capability,
      functions: assign ? [fn.id] : [],
      costUsd: null,
      fromCatalog: true,
    });
    setMessage(code ? { ok: false, text: gxError(lang, code) } : { ok: true, text: gc(lang, "added_ok") });
    setBusy(null);
  }

  const canSearchAt = canRefresh && (provider === "Replicate" || provider === "Runware") && search.trim().length >= 2;
  const date = (iso: string | null) => (iso ? new Date(iso).toLocaleString(lang) : gc(lang, "never"));

  function row(entry: CatalogEntry) {
    const { model, assessment } = entry;
    const id = `${model.provider}:${model.model}`;
    const added = isAdded(entry);
    const draftable = Boolean(contractFor(model.provider as CustomProvider, assessment.capability))
      || DRAFT_PROVIDERS[assessment.capability].includes(model.provider as CustomProvider);
    const multiplier = model.limits?.creditMultiplier;
    const reason = gc(lang, `rs_${assessment.reason}`);
    return (
      <li key={id} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 rounded-lg border border-border/50 bg-background/60 p-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate text-xs font-semibold text-foreground">{model.name || model.model}</span>
            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${BADGE[assessment.state]}`}>{gc(lang, `st_${assessment.state}`)}</span>
            {fresh(entry) && <span className="rounded-full border border-primary/40 px-2 py-0.5 text-[10px] text-primary">{gc(lang, "new_badge")}</span>}
          </div>
          <p className="truncate font-mono text-[11px] text-muted-foreground">{model.provider} · {model.model}</p>
          {(reason || model.providerStatusNote) && (
            <p className="text-[11px] text-muted-foreground">{[reason, model.providerStatusNote].filter(Boolean).join(" ")}</p>
          )}
          {assessment.state === "ready" && <p className="text-[11px] text-muted-foreground">{gc(lang, "st_ready_note")}</p>}
          <p className="text-[11px] text-muted-foreground">
            {typeof multiplier === "number"
              ? gc(lang, "rate", { n: multiplier, d: new Date(model.lastSeenAt).toLocaleDateString(lang) })
              : gc(lang, "cost_unknown")}
          </p>
        </div>
        <div className="shrink-0">
          {added ? (
            <span className="text-[11px] text-muted-foreground">{gc(lang, "registered")}</span>
          ) : !canManage || assessment.state === "unavailable" ? null : assessment.reason === "details_not_loaded" ? (
            <Button variant="outline" size="sm" className="h-8 text-xs" disabled={Boolean(busy) || props.locked}
              onClick={() => void act(`details:${id}`, () => details({ data: { model: model.model } }))}>
              {busy === `details:${id}` && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {gc(lang, "load_details")}
            </Button>
          ) : assessment.state === "needs_adapter" && !draftable ? null : (
            <Button variant="outline" size="sm" className="h-8 text-xs" disabled={Boolean(busy) || props.locked} onClick={() => void add(entry)}>
              {busy === `add:${id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              {gc(lang, assessment.state === "needs_adapter" ? "add_draft" : "add")}
            </Button>
          )}
        </div>
      </li>
    );
  }

  const rest = entries.filter((e) => !fresh(e));

  return (
    <section className="rounded-2xl border border-border/60 bg-card/80 p-5 shadow-sm backdrop-blur" aria-labelledby="find-generators-title">
      <h3 id="find-generators-title" className="text-sm font-semibold text-foreground">{gc(lang, "title")}</h3>
      <p className="mt-1 max-w-3xl text-xs text-muted-foreground">{gc(lang, "intro")}</p>

      <div className="mt-4 grid gap-3 md:grid-cols-3">
        <label className="block space-y-1">
          <span className={labelCls}>{gc(lang, "product")}</span>
          <select className={inputCls} value={product?.id ?? ""} onChange={(e) => {
            setProductId(e.target.value);
            setFunctionId(products.find((p) => p.id === e.target.value)?.functions[0]?.id ?? "");
          }}>
            {products.map((p) => <option key={p.id} value={p.id}>{t(p.titleKey)}</option>)}
          </select>
        </label>
        <label className="block space-y-1">
          <span className={labelCls}>{gc(lang, "fn")}</span>
          <select className={inputCls} value={fn?.id ?? ""} onChange={(e) => setFunctionId(e.target.value)}>
            {(product?.functions ?? []).map((f) => <option key={f.id} value={f.id}>{t(f.titleKey)}</option>)}
          </select>
        </label>
        <label className="block space-y-1">
          <span className={labelCls}>{gc(lang, "provider")}</span>
          <select className={inputCls} value={provider} onChange={(e) => setProvider(e.target.value as CatalogProvider | "")}>
            <option value="">{gc(lang, "all_providers")}</option>
            {CATALOG_PROVIDERS.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
      </div>

      <div className="mt-3 grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 sm:flex sm:flex-wrap">
        <label className="block min-w-0 space-y-1 sm:flex-1">
          <span className={labelCls}>{gc(lang, "search")}</span>
          <input className={inputCls} value={search} maxLength={80} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <Button variant="outline" size="sm" className="h-8 shrink-0 text-xs" disabled={!canSearchAt || Boolean(busy)}
          title={canRefresh ? undefined : gc(lang, "super_only")}
          onClick={() => void act("search", () => searchAt({ data: { provider: provider as CatalogProvider, query: search.trim() } }), (n) => gc(lang, "found", { n: n ?? 0 }))}>
          {busy === "search" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
          {gc(lang, "search_provider")}
        </Button>
        <Button variant="outline" size="sm" className="h-8 shrink-0 text-xs" disabled={!canRefresh || Boolean(busy)}
          title={canRefresh ? undefined : gc(lang, "super_only")} onClick={() => void refreshAll()}>
          <RefreshCw className={`h-3.5 w-3.5 ${busy === "refresh" ? "animate-spin" : ""}`} />
          {gc(lang, "refresh")}
        </Button>
        <Button variant="outline" size="sm" className="h-8 shrink-0 text-xs" disabled={!canManage || props.locked} onClick={props.onManual}>
          {gc(lang, "manual")}
        </Button>
      </div>

      {message && (
        <p role="status" className={`mt-3 rounded-md border px-3 py-2 text-xs ${message.ok ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-rose-200 bg-rose-50 text-rose-700"}`}>
          {message.text}
        </p>
      )}

      <ul className="mt-3 grid gap-1 text-[11px] text-muted-foreground sm:grid-cols-2">
        {PROVIDERS.map((info) => {
          const state = stateOf(info.id);
          return (
            <li key={info.id} className="min-w-0">
              <span className="font-medium text-foreground">{info.id}</span> — {gc(lang, `d_${info.discovery}`)}
              {info.discovery === "listing" && (
                <>
                  . {gc(lang, "updated")}: {date(state?.lastSuccessAt ?? null)}
                  {state?.lastSuccessAt && isStale(state) ? ` (${gc(lang, "stale")})` : ""}
                  {state?.lastError ? `. ${gc(lang, "last_error")}: ${state.lastError}` : ""}
                </>
              )}
            </li>
          );
        })}
      </ul>

      {!view ? (
        <p role="status" className="mt-4 text-xs text-muted-foreground">…</p>
      ) : entries.length === 0 ? (
        <p className="mt-4 text-xs text-muted-foreground">{gc(lang, "empty")}</p>
      ) : (
        <div className="mt-4 space-y-3">
          {newOnes.length > 0 && (
            <div>
              <h4 className={labelCls}>{gc(lang, "new_models")}</h4>
              <ul className="mt-2 space-y-2">{newOnes.slice(0, SHOWN).map(row)}</ul>
            </div>
          )}
          <ul className="space-y-2">{rest.slice(0, SHOWN).map(row)}</ul>
          {rest.length > SHOWN && <p className="text-[11px] text-muted-foreground">{gc(lang, "more", { n: SHOWN })}</p>}
          <p className="text-[11px] text-muted-foreground">{gc(lang, "cost_note")}</p>
        </div>
      )}

      {canRefresh && auto && (
        <div className="mt-4 border-t border-border pt-3">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={auto.enabled} onChange={(e) => setAuto({ ...auto, enabled: e.target.checked })} />
              {gc(lang, "auto")}
            </label>
            <label className="flex items-center gap-2">
              {gc(lang, "auto_hours")}
              <input className={`${inputCls} w-20`} inputMode="numeric" value={auto.hours} onChange={(e) => setAuto({ ...auto, hours: e.target.value })} />
            </label>
            <Button variant="outline" size="sm" className="h-8 text-xs" disabled={Boolean(busy) || !/^\d{1,3}$/.test(auto.hours) || Number(auto.hours) < 6 || Number(auto.hours) > 720}
              onClick={() => void act("auto", () => storeSchedule({ data: { enabled: auto.enabled, intervalHours: Number(auto.hours) } }))}>
              {gc(lang, "auto_save")}
            </Button>
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">{gc(lang, "auto_note")}</p>
        </div>
      )}
    </section>
  );
}
