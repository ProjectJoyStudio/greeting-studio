// Settings of an added Runware starting-scene model, entered by a Super Admin
// from the provider's documentation page. Only fixed choices and numbers: no
// parameter name and no address can be typed.
import type { Lang } from "@/lib/i18n/types";
import type { CustomGeneratorRecord } from "@/lib/admin/generators/custom";
import type { RunwareSceneConfig, RunwareSceneProblem, RunwareSceneReference } from "@/lib/admin/generators/scene-image";
import { gx } from "./generators-custom-i18n";

const inputCls =
  "w-full rounded-md border border-border/60 bg-background px-2 py-1.5 text-xs outline-none focus:border-primary/60";
const labelCls = "text-[11px] font-medium uppercase tracking-wide text-muted-foreground";

/** Form values: numbers stay text until saved, so an empty box means "not stated". */
export interface RunwareSceneDraft {
  textOnly: boolean;
  jpg: boolean;
  reference: RunwareSceneReference;
  maxReferences: string;
  width: string;
  height: string;
}

const text = (value: number | null) => (value === null ? "" : String(value));

export function runwareSceneDraftOf(config: RunwareSceneConfig): RunwareSceneDraft {
  return {
    textOnly: config.textOnly, jpg: config.jpg, reference: config.reference,
    maxReferences: text(config.maxReferences), width: text(config.width), height: text(config.height),
  };
}

/** An empty box is "not stated"; anything that is not a whole number stays invalid. */
export function runwareSceneConfigFrom(draft: RunwareSceneDraft): RunwareSceneConfig {
  const number = (value: string) => (value.trim() === "" ? null : /^\d{1,4}$/.test(value.trim()) ? Number(value.trim()) : Number.NaN);
  return {
    textOnly: draft.textOnly, jpg: draft.jpg, reference: draft.reference,
    maxReferences: number(draft.maxReferences), width: number(draft.width), height: number(draft.height),
  };
}

export function RunwareSceneSetup(props: {
  lang: Lang;
  value: RunwareSceneDraft;
  problem: RunwareSceneProblem | null;
  onChange: (next: RunwareSceneDraft) => void;
}) {
  const { lang, value, problem } = props;
  const set = (patch: Partial<RunwareSceneDraft>) => props.onChange({ ...value, ...patch });
  const tick = (key: "textOnly" | "jpg", label: string) => (
    <label className="flex min-w-0 items-start gap-2 text-xs">
      <input type="checkbox" className="mt-0.5 h-3.5 w-3.5 shrink-0" checked={value[key]}
        onChange={(e) => set({ [key]: e.target.checked })} />
      <span className="min-w-0 break-words">{gx(lang, label)}</span>
    </label>
  );
  const box = (key: "maxReferences" | "width" | "height", label: string, length: number) => (
    <label className="block min-w-0 space-y-1">
      <span className={labelCls}>{gx(lang, label)}</span>
      <input className={inputCls} inputMode="numeric" maxLength={length} value={value[key]}
        onChange={(e) => set({ [key]: e.target.value })} />
    </label>
  );
  return (
    <fieldset className="mt-3 space-y-3 rounded-md border border-border/60 p-3">
      <legend className={`${labelCls} px-1`}>{gx(lang, "ss_title")}</legend>
      <p className="text-[11px] text-muted-foreground">{gx(lang, "ss_intro")}</p>
      <div className="space-y-1.5">
        {tick("textOnly", "ss_text_only")}
        {tick("jpg", "ss_jpg")}
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <label className="block min-w-0 space-y-1">
          <span className={labelCls}>{gx(lang, "ss_reference")}</span>
          <select className={inputCls} value={value.reference} onChange={(e) => set({ reference: e.target.value as RunwareSceneReference })}>
            <option value="unset">{gx(lang, "rv_unset")}</option>
            <option value="inputs">{gx(lang, "ss_ref_inputs")}</option>
            <option value="root">{gx(lang, "ss_ref_root")}</option>
          </select>
        </label>
        {box("maxReferences", "ss_max", 2)}
      </div>

      <div className="space-y-1.5">
        <p className={labelCls}>{gx(lang, "ss_size")}</p>
        <div className="grid grid-cols-2 gap-3 md:max-w-sm">
          {box("width", "rv_width", 4)}
          {box("height", "rv_height", 4)}
        </div>
        <p className="text-[11px] text-muted-foreground">{gx(lang, "ss_size_hint")}</p>
      </div>

      {problem && (
        <p role="status" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {gx(lang, "rw_draft_reason")} {gx(lang, `rw_problem_${problem}`)}
        </p>
      )}
    </fieldset>
  );
}

/** The stored settings of an added starting-scene model, for review in the list. */
export function SceneModelFacts({ lang, record }: { lang: Lang; record: CustomGeneratorRecord }) {
  const profile = record.profile;
  const fill = (key: string, vars: Record<string, string | number>) =>
    Object.entries(vars).reduce((line, [name, value]) => line.replace(`{${name}}`, String(value)), gx(lang, key));
  if (profile?.kind === "replicate_scene") {
    return <span className="mt-1 block break-all text-[10px]">{fill("sf_replicate", { v: profile.version, f: profile.reference.field })}</span>;
  }
  if (profile?.kind === "runware_scene") {
    return (
      <span className="mt-1 block break-words text-[10px]">
        {fill("sf_runware", {
          f: profile.reference.mode === "inputs" ? "inputs.referenceImages" : "referenceImages",
          n: profile.reference.max, w: profile.size.width, h: profile.size.height,
        })}
      </span>
    );
  }
  return null;
}
