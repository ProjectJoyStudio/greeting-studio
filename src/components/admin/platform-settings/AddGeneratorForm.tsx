// Compact "Add generator" form of Admin → Generators. It only collects the
// description of a model; saving never switches the model on and never runs a
// connection check.
import { useMemo, useState } from "react";
import { Loader2, Save, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { Lang } from "@/lib/i18n/types";
import {
  CUSTOM_CAPABILITIES,
  contractFor,
  modelIdProblem,
  providersFor,
  type CustomCapability,
  type CustomGeneratorRecord,
  type CustomProvider,
} from "@/lib/admin/generators/custom";
import type { GeneratorFeatureDef } from "@/lib/admin/generators/registry";
import { gx, gxError } from "./generators-custom-i18n";

const inputCls =
  "w-full rounded-md border border-border/60 bg-background px-2 py-1.5 text-xs outline-none focus:border-primary/60";
const labelCls = "text-[11px] font-medium uppercase tracking-wide text-muted-foreground";

export interface AddGeneratorValues {
  key?: string | undefined;
  provider: string;
  model: string;
  displayName: string;
  capability: string;
  functions: string[];
  costUsd: number | null;
  /** True when the description was taken from the provider catalog. */
  fromCatalog?: boolean | undefined;
}

export function AddGeneratorForm(props: {
  lang: Lang;
  /** Translates the panel's own function and product titles. */
  t: (key: string) => string;
  features: GeneratorFeatureDef[];
  editing: CustomGeneratorRecord | null;
  onCancel: () => void;
  /** Resolves to an error code, or null when the model was stored. */
  onSave: (values: AddGeneratorValues) => Promise<string | null>;
}) {
  const { lang, t, editing } = props;
  const [capability, setCapability] = useState<CustomCapability>(editing?.capability ?? "image");
  const [provider, setProvider] = useState<CustomProvider>(editing?.provider ?? providersFor("image")[0]!);
  const [model, setModel] = useState(editing?.model ?? "");
  const [displayName, setDisplayName] = useState(editing?.displayName ?? "");
  const [functions, setFunctions] = useState<string[]>(editing?.functions ?? []);
  const [cost, setCost] = useState(editing?.costUsd === null || editing?.costUsd === undefined ? "" : String(editing.costUsd));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const providers = providersFor(capability);
  const contract = contractFor(provider, capability);
  const choices = useMemo(
    () =>
      props.features.flatMap((feature) =>
        feature.functions
          .filter((fn) => contract?.functions.includes(fn.id))
          .map((fn) => ({ id: fn.id, label: `${t(feature.titleKey)} · ${t(fn.titleKey)}` })),
      ),
    [props.features, contract, t],
  );

  function pickCapability(next: CustomCapability) {
    setCapability(next);
    const allowed = providersFor(next);
    const nextProvider = allowed.includes(provider) ? provider : allowed[0]!;
    setProvider(nextProvider);
    const nextContract = contractFor(nextProvider, next);
    setFunctions((prev) => prev.filter((id) => nextContract?.functions.includes(id)));
  }

  function pickProvider(next: CustomProvider) {
    setProvider(next);
    const nextContract = contractFor(next, capability);
    setFunctions((prev) => prev.filter((id) => nextContract?.functions.includes(id)));
  }

  const idProblem = model.trim() ? modelIdProblem(provider, model) : null;
  const costNumber = cost.trim() === "" ? null : Number(cost.replace(",", "."));
  const costBad = costNumber !== null && (!Number.isFinite(costNumber) || costNumber < 0);
  const ready = model.trim() && !idProblem && displayName.trim() && !costBad;

  async function submit() {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    const code = await props.onSave({
      ...(editing ? { key: editing.key } : {}),
      provider,
      model: model.trim(),
      displayName: displayName.trim(),
      capability,
      functions: contract ? functions : [],
      costUsd: costNumber,
    });
    setBusy(false);
    if (code) setError(gxError(lang, code));
  }

  const idHint = gx(lang, `gx_id_${provider === "Lovable AI" ? "lovable" : provider.toLowerCase()}`);

  return (
    <div className="rounded-2xl border border-primary/30 bg-card/80 p-5 shadow-sm">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-foreground">
          {gx(lang, editing ? "gx_edit_title" : "gx_add_title")}
        </h4>
        <Button variant="ghost" size="sm" onClick={props.onCancel} aria-label={gx(lang, "gx_cancel")}>
          <X className="h-4 w-4" />
        </Button>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <label className="block space-y-1">
          <span className={labelCls}>{gx(lang, "gx_capability")}</span>
          <select className={inputCls} value={capability} onChange={(e) => pickCapability(e.target.value as CustomCapability)}>
            {CUSTOM_CAPABILITIES.map((id) => (
              <option key={id} value={id}>{gx(lang, `cap_${id}`)}</option>
            ))}
          </select>
        </label>
        <label className="block space-y-1">
          <span className={labelCls}>{gx(lang, "gx_provider")}</span>
          <select className={inputCls} value={provider} onChange={(e) => pickProvider(e.target.value as CustomProvider)}>
            {providers.map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>
        </label>
        <label className="block space-y-1">
          <span className={labelCls}>{gx(lang, "gx_model_id")}</span>
          <input className={`${inputCls} font-mono`} value={model} maxLength={200} spellCheck={false} autoComplete="off"
            aria-invalid={Boolean(idProblem)} onChange={(e) => setModel(e.target.value)} />
          <span className={`block text-[11px] ${idProblem ? "text-rose-600" : "text-muted-foreground"}`}>
            {idProblem ? gxError(lang, idProblem) : idHint}
          </span>
        </label>
        <label className="block space-y-1">
          <span className={labelCls}>{gx(lang, "gx_name")}</span>
          <input className={inputCls} value={displayName} maxLength={120} onChange={(e) => setDisplayName(e.target.value)} />
        </label>
      </div>

      {contract ? (
        <>
          <p className="mt-3 text-[11px] text-muted-foreground">{gx(lang, `gx_contract_${capability}`)}</p>
          <fieldset className="mt-3">
            <legend className={labelCls}>{gx(lang, "gx_functions")}</legend>
            <p className="text-[11px] text-muted-foreground">{gx(lang, "gx_functions_hint")}</p>
            <div className="mt-2 grid gap-1.5 md:grid-cols-2">
              {choices.map((choice) => (
                <label key={choice.id} className="flex min-w-0 items-start gap-2 text-xs">
                  <input type="checkbox" className="mt-0.5 h-3.5 w-3.5 shrink-0" checked={functions.includes(choice.id)}
                    onChange={(e) => setFunctions((prev) => e.target.checked ? [...prev, choice.id] : prev.filter((id) => id !== choice.id))} />
                  <span className="min-w-0 break-words">{choice.label}</span>
                </label>
              ))}
            </div>
          </fieldset>
        </>
      ) : (
        <p className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {gx(lang, "gx_draft_note")} {gx(lang, `gx_need_${capability}`)}
        </p>
      )}

      <label className="mt-3 block max-w-xs space-y-1">
        <span className={labelCls}>{gx(lang, "gx_cost")}</span>
        <input className={inputCls} inputMode="decimal" value={cost} aria-invalid={costBad} onChange={(e) => setCost(e.target.value)} />
      </label>
      <p className={`mt-1 text-[11px] ${costNumber === null ? "text-amber-700" : "text-muted-foreground"}`}>
        {gx(lang, costNumber === null ? "gx_cost_missing" : "gx_cost_set")}
      </p>

      {error && (
        <p role="alert" className="mt-3 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        <Button size="sm" onClick={() => void submit()} disabled={!ready || busy}>
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
          {gx(lang, "gx_save")}
        </Button>
        <Button size="sm" variant="outline" onClick={props.onCancel} disabled={busy}>{gx(lang, "gx_cancel")}</Button>
      </div>
    </div>
  );
}
